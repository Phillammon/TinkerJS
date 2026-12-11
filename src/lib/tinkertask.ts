import { Item } from "data-of-loathing";
import { Client, gameData, Player } from "kol.js";

import { Task } from "./types.js";
import { KmailMessage } from "kol.js/domains/KmailMailbox";
import { relevantItemsAndEffects } from "./gameconstants.js";
import { TinkerState } from "./state.js";
import { config } from "./config.js";
import { log } from "./logger.js";

const methods = ["cook", "smith", "cocktail"];
const pasteMethods = ["combine", "cook", "smith", "cocktail"];

const extractCreatedItems = (response: string): [number, number][] => {
  const quantitiesByDescId = new Map<number, number>();
  const itemTablePattern =
    /<table\b[^>]*\brel=["']([^"']+)["'][^>]*>([\s\S]*?)<\/table>/gi;

  for (const match of response.matchAll(itemTablePattern)) {
    const rel = match[1]!;
    const contents = match[2]!;
    const descIdMatch = contents.match(/descitem\((\d+)\)/);
    const quantityMatch = rel.match(/(?:^|[&;])n=(\d(?:[\d,]*\d)?)/);
    if (descIdMatch) {
      const descId = parseInt(descIdMatch[1]!, 10);
      const quantity = quantityMatch
        ? parseInt(quantityMatch[1]!.replace(/,/g, ""), 10)
        : 1;
      quantitiesByDescId.set(
        descId,
        (quantitiesByDescId.get(descId) ?? 0) + quantity,
      );
    }
  }

  return Array.from(quantitiesByDescId.entries());
};

export const Tinker: Task = {
  name: "Tinker",
  done: async (client) => {
    return !(await client.kmail.fetch()).length;
  },
  execute: async (client, state) => {
    const currentMail = await client.kmail.fetch();
    log.info("Tinker mail queue sampled", {
      messageCount: currentMail.length,
      messageIds: currentMail.slice(0, 10).map((mail) => mail.id),
    });
    const mailToProcess = currentMail[0] as KmailMessage | undefined;
    if (!mailToProcess) {
      log.warn("Tinker execute found no message after done check");
      return false;
    }
    const player = (await mailToProcess.who.fetch({
      cache: false,
    })) as Player.Profiled;
    log.info(
      `Processing Kmail ${mailToProcess.id} from ${player.name} (${player.id})`,
    );
    log.debug("Kmail message contents", {
      messageId: mailToProcess.id,
      message: mailToProcess.msg,
      insideNote: mailToProcess.insideNote,
    });
    const { chalk, paste, otherItems, hasUnopenedPackage } =
      extractItemsFromKmail(mailToProcess);
    log.info("Tinker task inputs", {
      messageId: mailToProcess.id,
      playerId: player.id,
      items: Array.from(mailToProcess.items.entries()).map(
        ([item, quantity]) => ({
          item: item.name,
          quantity,
        }),
      ),
      meat: mailToProcess.meat,
      chalk,
      paste,
    });
    log.debug("Extracted Kmail contents", {
      messageId: mailToProcess.id,
      playerId: player.id,
      chalk,
      paste,
      itemCount: otherItems.reduce(
        (total, [, quantity]) => total + quantity,
        0,
      ),
      distinctItemCount: otherItems.length,
      hasUnopenedPackage,
    });
    if (hasUnopenedPackage) {
      log.warn(
        `Kmail ${mailToProcess.id} contains only unopened gift packages; rerunning package opening`,
        {
          packageCount: Array.from(mailToProcess.items.entries())
            .filter(([item]) => relevantItemsAndEffects.PACKAGES.includes(item))
            .reduce((total, [, quantity]) => total + quantity, 0),
        },
      );
      return false;
    }
    if (chalk) {
      log.debug(`Detected ${chalk} chalk`, { messageId: mailToProcess.id });
    }
    if (otherItems.length) {
      log.debug("Detected crafting items", {
        messageId: mailToProcess.id,
        items: otherItems.map(([item, quantity]) => ({
          item: item.name,
          quantity,
        })),
      });
    }

    if (
      otherItems.some(([item]) =>
        relevantItemsAndEffects.PRANK_ITEMS.includes(item),
      )
    ) {
      log.warn(`Blocking Prank Item Sender ${player.name} (${player.id})`, {
        messageId: mailToProcess.id,
        prankItems: otherItems
          .filter(([item]) =>
            relevantItemsAndEffects.PRANK_ITEMS.includes(item),
          )
          .map(([item]) => item.name),
      });
      await client.chat.macro(`/baleet ${player.name}`);
      await client.kmail.delete([mailToProcess.id]);
      return true;
    }
    const craftStarted = Date.now();
    const chalkResult = await processChalk(player.id, chalk, client, state);

    const craftResult = await attemptCrafting(
      player.id,
      otherItems,
      paste,
      client,
      state,
    );
    log.info(`Tinker task outputs for Kmail ${mailToProcess.id}`, {
      playerId: player.id,
      elapsedMs: Date.now() - craftStarted,
      craftsAttempted: craftResult.craftsAttempted,
      craftsSuccessful: craftResult.craftsSuccessful,
      result: craftResult.result,
      yieldedItems: craftResult.yieldedItems.map(([item, quantity]) => ({
        item: item.name,
        quantity,
      })),
      returnedMeat: mailToProcess.meat,
      yieldedItemCount: craftResult.yieldedItems.reduce(
        (total, [, quantity]) => total + quantity,
        0,
      ),
      chalkFound: chalkResult.chalkFound,
      remainingDaily: craftResult.remainingDaily,
      remainingBanked: craftResult.remainingBanked,
    });

    const chalkMessage = chalkResult.chalkFound
      ? `Detected ${chalkResult.chalkFound} handful${chalkResult.chalkFound === 1 ? "" : "s"} of hand chalk. ${chalkResult.craftsAdded} crafts were added to your banked crafts pool.`
      : null;
    const craftMessage = `${craftResult.result}\n\n${craftResult.bankedCraftsSpent || craftResult.dailyCraftsSpent ? `This cost ${craftResult.dailyCraftsSpent} of your daily crafts${craftResult.craftsSuccessful > craftResult.dailyCraftsSpent ? ` and ${craftResult.bankedCraftsSpent} of your banked crafts` : ""}.` : "This did not cost any of your daily or banked crafts."}`;
    const remainingMessage = `You currently have ${craftResult.remainingDaily} daily craft${craftResult.remainingDaily === 1 ? "" : "s"} and ${craftResult.remainingBanked} banked craft${craftResult.remainingBanked === 1 ? "" : "s"} available. (You can send me handfuls of hand chalk to bank ${config.CRAFTS_PER_CHALK} crafts per handful)`;
    const usesGiftPackages =
      player.inHardcore ||
      player.inRonin ||
      player.path === "Legacy of Loathing";
    const yieldMessage = craftResult.yieldedItems.reduce(
      (acc, curr) => `${acc}\n- ${curr[1]}x ${(curr[0] as Item).name}`,
      "As you are in Ronin, Hardcore, or Legacy of Loathing, you will recieve the following back in gift packages:",
    );
    const replyMessage = `${chalkMessage ? `${chalkMessage}\n\n` : ""}${craftMessage}\n\n${usesGiftPackages && craftResult.yieldedItems.length ? `${yieldMessage}\n\n` : ""}${remainingMessage}\n\nThank you for tinkering. Have a nice day!`;

    log.debug(`Deleting processed Kmail ${mailToProcess.id}`);
    await client.kmail.delete([mailToProcess.id]);
    log.info(`Deleted processed Kmail ${mailToProcess.id}`);

    if (usesGiftPackages) {
      log.info("Sending Tinker reply kmail", {
        messageId: mailToProcess.id,
        recipientId: player.id,
        message: replyMessage,
      });
      await client.kmail.send(player.id, replyMessage);
      log.info("Sent Tinker reply kmail", {
        messageId: mailToProcess.id,
        recipientId: player.id,
      });
      for (let [item, quantity] of craftResult.yieldedItems) {
        log.info("Sending Tinker gift package", {
          messageId: mailToProcess.id,
          recipientId: player.id,
          items: [{ item: item.name, quantity }],
        });
        await client.fetchText("town_sendgift.php", {
          method: "POST",
          form: {
            towho: player.id,
            contact: 0,
            note: `This package contains: ${quantity}x ${item.name}`,
            insidenote: "Thank you for tinkering!",
            whichpackage: 1,
            fromwhere: 0,
            howmany1: `${quantity}`,
            whichitem1: `${item.id}`,
            sendmeat: "",
            action: "Yep.",
          },
        });
        log.info("Sent Tinker gift package", {
          messageId: mailToProcess.id,
          recipientId: player.id,
          items: [{ item: item.name, quantity }],
        });
        if (mailToProcess.meat) {
          log.info("Sending Tinker meat gift package", {
            messageId: mailToProcess.id,
            recipientId: player.id,
            meat: mailToProcess.meat,
          });
          await client.fetchText("town_sendgift.php", {
            method: "POST",
            form: {
              towho: player.id,
              contact: 0,
              note: `This package contains: ${mailToProcess.meat} meat`,
              insidenote: "Thank you for tinkering!",
              whichpackage: 1,
              fromwhere: 0,
              sendmeat: mailToProcess.meat,
              action: "Yep.",
            },
          });
          log.info("Sent Tinker meat gift package", {
            messageId: mailToProcess.id,
            recipientId: player.id,
            meat: mailToProcess.meat,
          });
        }
      }
    } else {
      const returnedItems = craftResult.yieldedItems.map(
        ([item, quantity]) => ({
          item: item.name,
          quantity,
        }),
      );
      log.info("Sending Tinker reply kmail", {
        messageId: mailToProcess.id,
        recipientId: player.id,
        message: replyMessage,
        items: returnedItems,
        meat: mailToProcess.meat,
      });
      await client.kmail.send(player.id, replyMessage, {
        items: new Map(craftResult.yieldedItems),
        ...(mailToProcess.meat ? { meat: mailToProcess.meat } : {}),
      });
      log.info("Sent Tinker reply kmail", {
        messageId: mailToProcess.id,
        recipientId: player.id,
        items: returnedItems,
        meat: mailToProcess.meat,
      });
    }

    if (craftResult.yieldedItems.length) {
      log.debug("Yielded and returned items", {
        messageId: mailToProcess.id,
        items: craftResult.yieldedItems.map(([item, quantity]) => ({
          item: item.name,
          quantity,
        })),
      });
    }
    return true;
  },
};

const extractItemsFromKmail: (kmail: KmailMessage) => {
  chalk: number;
  paste: number;
  otherItems: [Item, number][];
  hasUnopenedPackage: boolean;
} = (kmail: KmailMessage) => {
  const chalkCount = kmail.items.get(relevantItemsAndEffects.CHALK);
  const pasteCount = kmail.items.get(relevantItemsAndEffects.MEATPASTE);
  const itemsInKmail = Array.from(kmail.items.entries() || []);
  const craftComponents = itemsInKmail.filter(
    ([item]) =>
      ![
        relevantItemsAndEffects.CHALK,
        relevantItemsAndEffects.MEATPASTE,
        ...relevantItemsAndEffects.PACKAGES,
      ].includes(item),
  );
  const hasUnopenedPackage =
    itemsInKmail.length === 1 &&
    itemsInKmail.every(([item]) =>
      relevantItemsAndEffects.PACKAGES.includes(item),
    ) &&
    kmail.meat === 0;
  return {
    chalk: chalkCount ?? 0,
    paste: pasteCount ?? 0,
    otherItems: craftComponents,
    hasUnopenedPackage,
  };
};

const processChalk: (
  id: number,
  chalk: number,
  client: Client,
  state: TinkerState,
) => Promise<{
  chalkFound: number;
  craftsAdded: number;
  bankedCrafts: number;
}> = async (id, chalk, client, state) => {
  const newCrafts =
    (state.bankedMap.get(id) ?? 0) + config.CRAFTS_PER_CHALK * chalk;
  state.bankedMap.set(id, newCrafts);
  state.save();
  return {
    chalkFound: chalk,
    craftsAdded: chalk * config.CRAFTS_PER_CHALK,
    bankedCrafts: newCrafts,
  };
};

const attemptCrafting: (
  id: number,
  items: [Item, number][],
  paste: number,
  client: Client,
  state: TinkerState,
) => Promise<{
  result: string;
  craftsAttempted: number;
  craftsSuccessful: number;
  yieldedItems: [Item, number][];
  remainingDaily: number;
  remainingBanked: number;
  dailyCraftsSpent: number;
  bankedCraftsSpent: number;
}> = async (id, items, paste, client, state) => {
  if (items.length > 2 || items.length === 0) {
    return {
      result:
        items.length === 0
          ? "I didn't see any crafting components, sorry."
          : "I don't know what to do with that many crafting components, sorry. If you want me to do multi-stage crafting, send me each stage one by one, please.",
      craftsAttempted: 0,
      craftsSuccessful: 0,
      yieldedItems: items,
      remainingBanked: state.bankedMap.get(id) ?? 0,
      remainingDaily: state.todayMap.get(id) ?? 100,
      dailyCraftsSpent: 0,
      bankedCraftsSpent: 0,
    };
  } else {
    let components = items.map(([item]) => item);
    let componentQuantity = Math.min(...items.map(([_item, count]) => count));
    let availableCrafts =
      (state.todayMap.get(id) ?? config.DAILY_FREE_CRAFTS) +
      (state.bankedMap.get(id) ?? 0);
    if (components.length === 1) {
      components = [components[0] as Item, components[0] as Item];
      componentQuantity = Math.floor(componentQuantity / 2);
    }
    if (availableCrafts === 0) {
      return {
        result: `I detected crafting components, but you've used all your daily free crafts, and don't have any banked crafts left. You are granted ${config.CRAFTS_PER_CHALK} banked crafts for every handful of hand chalk you send me- you would need to send ${Math.ceil(componentQuantity / config.CRAFTS_PER_CHALK)} handful${componentQuantity > config.CRAFTS_PER_CHALK ? "s" : ""} of hand chalk to complete this crafting operation, or wait until tomorrow.`,
        craftsAttempted: 0,
        craftsSuccessful: 0,
        yieldedItems: items,
        remainingBanked: state.bankedMap.get(id) ?? 0,
        remainingDaily: state.todayMap.get(id) ?? config.DAILY_FREE_CRAFTS,
        dailyCraftsSpent: 0,
        bankedCraftsSpent: 0,
      };
    }
    const craftsToAttempt = paste
      ? Math.min(
          componentQuantity,
          paste,
          availableCrafts,
          config.MAX_CRAFTS_PER_KMAIL,
        )
      : Math.min(
          componentQuantity,
          availableCrafts,
          config.MAX_CRAFTS_PER_KMAIL,
        );
    let creationResult = null;
    let creationResponse: string | null = null;
    let usedTea = false;

    log.debug(`Attempting ${craftsToAttempt} crafts for player ${id}`, {
      componentIds: components.map((item) => item.id),
      paste,
      availableCrafts,
      methods: paste ? pasteMethods : methods,
    });
    for (let method of paste ? pasteMethods : methods) {
      const result = await client.fetchText("craft.php", {
        method: "POST",
        query: {
          mode: method,
          action: "craft",
          qty: craftsToAttempt,
          a: (components[0] as Item).id,
          b: (components[1] as Item).id,
        },
      });
      creationResult = result.match(/descitem\([0-9]+\)/);
      usedTea = !!result.match(/eff\(\"5b0e09a1f70166801bef5436b5abd745\"\)/);
      if (creationResult) {
        creationResponse = result;
        log.debug(`Craft method ${method} succeeded for player ${id}`, {
          descIds: extractCreatedItems(result).map(([descId, quantity]) => ({
            descId,
            quantity,
          })),
          usedTea,
        });
        break;
      }
    }
    if (creationResult) {
      const primaryDescId = parseInt(creationResult[0].replace(/\D/g, ""));
      const createdItem = await gameData.findItemByDescId(primaryDescId);
      if (createdItem) {
        const attemptedCrafts = componentQuantity;
        const successfulCrafts = craftsToAttempt;
        const dailyCraftsSpent = usedTea
          ? Math.min(
              state.todayMap.get(id) ?? config.DAILY_FREE_CRAFTS,
              successfulCrafts,
            )
          : 0;
        const bankedCraftsSpent = usedTea
          ? successfulCrafts - dailyCraftsSpent
          : 0;
        if (usedTea) {
          state.todayMap.set(
            id,
            (state.todayMap.get(id) ?? config.DAILY_FREE_CRAFTS) -
              dailyCraftsSpent,
          );
          state.bankedMap.set(
            id,
            (state.bankedMap.get(id) ?? 0) - bankedCraftsSpent,
          );
          state.save();
        }
        const itemsToReturn: [Item, number][] = items
          .map(
            ([item, count]) =>
              [
                item,
                count -
                  (items.length === 1
                    ? successfulCrafts * 2
                    : successfulCrafts),
              ] as [Item, number],
          )
          .filter(([_item, count]) => count > 0);
        let message = "";
        if (createdItem.tradeable) {
          const createdItems = extractCreatedItems(creationResponse ?? "");
          const primaryCreatedItem = createdItems.find(
            ([descId]) => descId === primaryDescId,
          );
          if (primaryCreatedItem) {
            if (successfulCrafts > 1 && primaryCreatedItem[1] === 1) {
              primaryCreatedItem[1] = successfulCrafts;
            }
          } else {
            createdItems.push([primaryDescId, successfulCrafts]);
          }

          for (const [descId, quantity] of createdItems) {
            const item = await gameData.findItemByDescId(descId);
            if (!item?.tradeable) continue;

            const existingItem = itemsToReturn.find(
              ([returnedItem]) => returnedItem.id === item.id,
            );
            if (existingItem) {
              existingItem[1] += quantity;
            } else {
              itemsToReturn.push([item, quantity]);
            }
          }
          if (successfulCrafts === attemptedCrafts) {
            message = `Successfully crafted ${successfulCrafts}x ${successfulCrafts > 1 ? (createdItem.plural ?? createdItem.name) : createdItem.name}`;
          } else {
            const neededChalk = Math.ceil(
              (attemptedCrafts - successfulCrafts) / config.CRAFTS_PER_CHALK,
            );
            message = `I tried to craft ${attemptedCrafts}x ${attemptedCrafts > 1 ? (createdItem.plural ?? createdItem.name) : createdItem.name}, but you only have ${successfulCrafts} craft${successfulCrafts > 1 ? "s" : ""} left for today. To craft the rest, either send ${neededChalk} handful${neededChalk > 1 ? "s" : ""} of hand chalk along with the rest of the components, or wait for tomorrow.`;
          }
        } else {
          message = `I successfully crafted ${successfulCrafts}x ${createdItem.name}, but those aren't tradeable, so I can't send them back. Sorry.`;
        }
        if (
          attemptedCrafts === config.MAX_CRAFTS_PER_KMAIL &&
          attemptedCrafts < Math.min(componentQuantity, availableCrafts)
        ) {
          message += `\n\n(I only attempt a maximum of ${config.MAX_CRAFTS_PER_KMAIL} crafts per kmail. If you want to craft more items than that, please split them up into multiple kmails.)`;
        }
        return {
          result: message,
          craftsAttempted: attemptedCrafts,
          craftsSuccessful: successfulCrafts,
          yieldedItems: itemsToReturn as [Item, number][],
          remainingBanked: state.bankedMap.get(id) ?? 0,
          remainingDaily: state.todayMap.get(id) ?? config.DAILY_FREE_CRAFTS,
          dailyCraftsSpent: dailyCraftsSpent,
          bankedCraftsSpent: bankedCraftsSpent,
        };
      }
    } else {
      log.warn(`No craft result found for player ${id}`, {
        craftsToAttempt,
        componentIds: components.map((item) => item.id),
        paste,
      });
      return {
        result:
          items.length === 1
            ? `I tried crafting your ${components[0]?.name} with itself, but it didn't craft into anything. If you were trying to get me to craft a pasting recipe, please send the requisite meat paste as well.`
            : `I tried crafting your ${components[0]?.name} and ${components[1]?.name} together, but they didn't craft into anything. If you were trying to get me to craft a pasting recipe, please send the requisite meat paste as well.`,
        craftsAttempted: 0,
        craftsSuccessful: 0,
        yieldedItems: items,
        remainingBanked: state.bankedMap.get(id) ?? 0,
        remainingDaily: state.todayMap.get(id) ?? config.DAILY_FREE_CRAFTS,
        dailyCraftsSpent: 0,
        bankedCraftsSpent: 0,
      };
    }
  }
  log.error("Reached an unexpected state while tinkering", {
    playerId: id,
    itemIds: items.map(([item]) => item.id),
    paste,
  });
  return {
    result:
      "In theory it should not be possible to ever reach this message. If you are reading this, please contact Phillammon (#2393910) and tell him what you did.",
    craftsAttempted: 0,
    craftsSuccessful: 0,
    yieldedItems: items,
    remainingBanked: state.bankedMap.get(id) ?? 0,
    remainingDaily: state.todayMap.get(id) ?? 100,
    dailyCraftsSpent: 0,
    bankedCraftsSpent: 0,
  };
};
