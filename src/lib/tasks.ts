import { config } from "./config.js";
import { Task } from "./types.js";
import { Tinker } from "./tinkertask.js";
import { relevantItemsAndEffects } from "./gameconstants.js";
import { Item } from "data-of-loathing";
import { log } from "./logger.js";

const HealUp: Task = {
  name: "Healing Up",
  done: async (client) => {
    const beatenUpTurns =
      (await client.effects.remainingEffectTurns(
        relevantItemsAndEffects.BEATEN_UP,
      )) ?? 0;
    const isDone = client.hp > 99 && beatenUpTurns === 0;
    log.debug("Healing task status details", {
      hp: client.hp,
      beatenUpTurns,
      isDone,
    });
    return isDone;
  },
  execute: async (client) => {
    log.debug("Requesting rest at campground");
    await client.fetchText("campground.php", {
      query: {
        method: "GET",
        action: "rest",
      },
    });
    log.info("Rest request completed", { hp: client.hp });
    return true;
  },
};
const DetectRollover: Task = {
  name: "Detect Rollover",
  done: async (client) => {
    const isDone = client.inebriety > 0;
    log.debug("Rollover task status details", {
      inebriety: client.inebriety,
      isDone,
    });
    return isDone;
  },
  execute: async (client, state) => {
    log.info("Starting rollover actions", { inebriety: client.inebriety });
    await client.fetchText("cafe.php", {
      method: "POST",
      query: {
        cafeid: "2",
        action: "CONSUME!",
        whichitem: "-3",
      },
    });
    state.rollover();
    log.debug("Daily craft state cleared for rollover");
    await client.fetchText("inv_use.php", {
      query: {
        method: "GET",
        which: "3",
        whichitem: "10917",
      },
    });
    log.info("Rollover actions completed");
    return true;
  },
};

const SpamOffChatEffects: Task = {
  name: "Spamming Off Chat Effects",
  done: async (client) => {
    const effectStatuses = await Promise.all(
      relevantItemsAndEffects.ANNOYING_EFFECTS.map(async (effect) => ({
        effect: effect.name,
        turns: (await client.effects.remainingEffectTurns(effect)) ?? 0,
      })),
    );
    const isDone = effectStatuses.every(({ turns }) => turns === 0);
    log.debug("Off-chat effect task status details", {
      effects: effectStatuses,
      isDone,
    });
    return isDone;
  },
  execute: async (client, state) => {
    await client.chat.macro(`/talkie Spamming off annoying chat effect`);
    log.info("Off-chat effect message sent");
    return true;
  },
};

const ChatBeacon: Task = {
  name: "Announce In Chat",
  done: async (client, state) => {
    const currentBeacon = Math.floor(
      Date.now() / (1000 * config.TRADE_BEACON_DELAY),
    );
    const isDone = state.lastBeacon === currentBeacon;
    log.debug("Chat beacon task status details", {
      lastBeacon: state.lastBeacon,
      currentBeacon,
      isDone,
    });
    return isDone;
  },
  execute: async (client, state) => {
    await client.chat.macro(
      `/trade Let me craft for you! ${config.DAILY_FREE_CRAFTS} turn-taking crafts per day free per player, just send me your crafting components!`,
    );
    state.lastBeacon = Math.floor(
      Date.now() / (1000 * config.TRADE_BEACON_DELAY),
    );
    log.info("Trade beacon sent", { lastBeacon: state.lastBeacon });
    return true;
  },
};

const UseChalk: Task = {
  name: "Use Handfuls of Hand Chalk",
  done: async (client) => {
    const craftTeaTurns = await client.effects.remainingEffectTurns(
      relevantItemsAndEffects.CRAFTTEA,
    );
    const chalkCount =
      (await client.inventory.get()).get(relevantItemsAndEffects.CHALK) ?? 0;
    const isDone =
      craftTeaTurns >= config.CRAFT_TEA_TO_MAINTAIN || chalkCount === 0;
    log.debug("Use chalk task status details", {
      craftTeaTurns,
      targetTurns: config.CRAFT_TEA_TO_MAINTAIN,
      chalkCount,
      isDone,
    });
    return isDone;
  },
  execute: async (client) => {
    const chalkToUse = Math.min(
      (await client.inventory.get()).get(relevantItemsAndEffects.CHALK) ?? 0,
      Math.ceil(
        (config.CRAFT_TEA_TO_MAINTAIN -
          (await client.effects.remainingEffectTurns(
            relevantItemsAndEffects.CRAFTTEA,
          ))) /
          69,
      ),
    );
    log.info("Using hand chalk", { chalkToUse });
    await client.fetchText("multiuse.php", {
      query: {
        method: "GET",
        quantity: `${chalkToUse}`,
        whichitem: "1794",
        action: "useitem",
      },
    });
    log.debug("Hand chalk use request completed");
    return true;
  },
};

const UpkeepEmpathy: Task = {
  name: "Upkeep Empathy of the Newt",
  done: async (client) => {
    const effectTurns = await client.effects.remainingEffectTurns(
      relevantItemsAndEffects.EMPATHY,
    );
    const isDone = effectTurns > 0;
    log.debug("Empathy task status details", { effectTurns, isDone });
    return isDone;
  },
  execute: async (client) => {
    await client.fetchText("runskillz.php", {
      method: "GET",
      query: {
        action: "Skillz",
        targetplayer: 0,
        quantity: 10,
        whichskill: 2009,
      },
    });
    log.info("Empathy of the Newt cast request completed");
    return true;
  },
};

const UpkeepPolka: Task = {
  name: "Upkeep Polka of Plenty",
  done: async (client) => {
    const effectTurns = await client.effects.remainingEffectTurns(
      relevantItemsAndEffects.POLKA,
    );
    const isDone = effectTurns > 0;
    log.debug("Polka task status details", { effectTurns, isDone });
    return isDone;
  },
  execute: async (client) => {
    await client.fetchText("runskillz.php", {
      method: "GET",
      query: {
        action: "Skillz",
        targetplayer: 0,
        quantity: 10,
        whichskill: 6006,
      },
    });
    log.info("Polka of Plenty cast request completed");
    return true;
  },
};

const OpenGiftPackages: Task = {
  name: "Open Gift Packages",
  done: async (client) => {
    const inventory = await client.inventory.get();
    const packages = relevantItemsAndEffects.PACKAGES.map((giftpackage) => ({
      item: giftpackage.name,
      quantity: inventory.get(giftpackage) ?? 0,
    }));
    const isDone = packages.every(({ quantity }) => quantity === 0);
    log.debug("Gift package task status details", {
      packages,
      isDone,
    });
    return isDone;
  },
  execute: async (client) => {
    const inventory = await client.inventory.get();
    const packages = relevantItemsAndEffects.PACKAGES.map((giftpackage) => [
      giftpackage,
      inventory.get(giftpackage) ?? 0,
    ] as const).filter(([, quantity]) => quantity > 0);

    log.info(
      "Opening gift packages",
      packages.map(([giftpackage, quantity]) => ({
        item: giftpackage.name,
        quantity,
      })),
    );
    for (const [giftpackage, quantity] of packages) {
      await client.fetchText("inv_use.php", {
        method: "GET",
        query: {
          which: 3,
          whichitem: (giftpackage as Item).id,
        },
      });
      log.debug(`Opened ${quantity}x ${giftpackage.name}`);
    }
    log.info("Gift package opening requests completed", {
      packageTypes: packages.length,
    });
    return true;
  },
};

const GetWorthless: Task = {
  name: "Get Worthless Trinkets",
  done: async (client) => {
    const inventory = await client.inventory.get();
    const trinkets = relevantItemsAndEffects.TRINKETS.map((trinket) => ({
      item: trinket.name,
      quantity: inventory.get(trinket) ?? 0,
    }));
    const isDone = trinkets.every(({ quantity }) => quantity > 0);
    log.debug("Worthless trinket task status details", {
      trinkets,
      isDone,
    });
    return isDone;
  },
  execute: async (client) => {
    log.info("Buying and using a worthless trinket");
    await client.fetchText("shop.php", {
      method: "GET",
      query: {
        whichshop: "generalstore",
        action: "buyitem",
        quantity: 1,
        whichrow: 648,
      },
    });
    await client.fetchText("inv_use.php", {
      method: "GET",
      query: {
        which: 3,
        whichitem: 23,
      },
    });
    log.debug("Worthless trinket use request completed");
    return true;
  },
};

const GetClovers: Task = {
  name: "Get 11-leaf Clovers",
  done: async (client) => {
    const hermitText = await client.fetchText("hermit.php", {
      method: "GET",
    });
    const isDone = hermitText.includes("out of stock for today");
    log.debug("Clover task status details", {
      outOfStock: isDone,
      responseLength: hermitText.length,
    });
    return isDone;
  },
  execute: async (client) => {
    const response = await client.fetchText("hermit.php", {
      method: "POST",
      query: {
        action: "trade",
        whichitem: "10881",
        quantity: "1",
      },
    });
    log.info("Clover trade request completed", {
      responseLength: response.length,
    });
    return true;
  },
};

const StockClovers: Task = {
  name: "Stock clovers in mall",
  done: async (client) => {
    const cloverCount =
      (await client.inventory.get()).get(relevantItemsAndEffects.CLOVER) ?? 0;
    const isDone = cloverCount === 0;
    log.debug("Stock clover task status details", { cloverCount, isDone });
    return isDone;
  },
  execute: async (client) => {
    const response = await client.fetchText("backoffice.php", {
      method: "GET",
      query: {
        itemid: "10881",
        quantity: "*",
        price: "30000",
        limit: "",
        action: "additem",
        neveragain: 0,
        priceok: 0,
      },
    });
    log.info("Clover mall listing request completed", {
      responseLength: response.length,
    });
    return true;
  },
};

const EatEggs: Task = {
  name: "Buy and eat pickled eggs",
  done: async (client) => {
    const isDone = client.fullness > 14;
    log.debug("Pickled egg task status details", {
      fullness: client.fullness,
      isDone,
    });
    return isDone;
  },
  execute: async (client) => {
    log.info("Buying a pickled egg", { fullness: client.fullness });
    await client.fetchText("shop.php", {
      method: "GET",
      query: {
        whichshop: "generalstore",
        action: "buyitem",
        quantity: 1,
        whichrow: 646,
      },
    });
    const result = await client.consumption.eat(
      relevantItemsAndEffects.PICKLEDEGG,
    );
    if (!result.success) {
      log.warn("Pickled egg consumption failed", { fullness: client.fullness });
    } else {
      log.info("Pickled egg consumed", { fullness: client.fullness });
    }
    return result.success;
  },
};

const DrinkIPA: Task = {
  name: "Drink IPA at Gnomish Microbrewery",
  done: async (client) => {
    const isDone = client.inebriety > 13;
    log.debug("IPA task status details", {
      inebriety: client.inebriety,
      isDone,
    });
    return isDone;
  },
  execute: async (client) => {
    await client.fetchText("cafe.php", {
      method: "POST",
      query: {
        cafeid: "2",
        action: "CONSUME!",
        whichitem: "-3",
      },
    });
    log.info("IPA drink request completed", { inebriety: client.inebriety });
    return true;
  },
};

const AlertSeventeen: Task = {
  name: "Alert 17-Ball",
  done: async (client) => {
    const count =
      (await client.inventory.get()).get(
        relevantItemsAndEffects.SEVENTEENBALL,
      ) ?? 0;
    const isDone = count === 0;
    log.debug("17-Ball task status details", { count, isDone });
    return isDone;
  },
  execute: async (client) => {
    log.warn("17-Ball found; notifying operator and moving it to the closet");
    if (config.OPERATOR_ID) {
      await client.kmail.send(
        config.OPERATOR_ID,
        "Seventeen-Ball Found\nSeventeen-Ball Found\nSeventeen-Ball Found\nSeventeen-Ball Found\nSeventeen-Ball Found\nSeventeen-Ball Found",
      );
      log.info("17-Ball notification sent", { operatorId: config.OPERATOR_ID });
    } else {
      log.warn("17-Ball notification skipped because OPERATOR_ID is not configured");
    }
    await client.closet.deposit(relevantItemsAndEffects.SEVENTEENBALL, 1);
    log.info("17-Ball deposited in closet");
    return true;
  },
};

const FarmChalk: Task = {
  name: "Farm Chalk in Billiards Room",
  done: async (client) => {
    const isDone = client.adventures < 11 || client.inebriety > 14;
    log.debug("Chalk farming task status details", {
      adventures: client.adventures,
      inebriety: client.inebriety,
      isDone,
    });
    return isDone;
  },
  execute: async (client) => {
    log.info("Starting billiards-room chalk adventure", {
      adventures: client.adventures,
      inebriety: client.inebriety,
    });
    const adventureResult = await client.adventure.adventure(391);
    if (!adventureResult.success) {
      log.warn("Chalk adventure failed");
      return false;
    }
    log.debug("Chalk adventure result", { type: adventureResult.type });
    if (adventureResult?.type === "combat") {
      // run macro
    } else {
      log.debug("Resolving billiards-room choices");
      await client.adventure.choice(900, 2);
      await client.adventure.choice(942, 1);
    }
    log.info("Chalk farming adventure completed", {
      adventures: client.adventures,
    });
    return true;
  },
};

const Nightcap: Task = {
  name: "Drink Nightcap and Clean Up",
  done: async (client) => {
    const isDone = client.inebriety > 14;
    log.debug("Nightcap task status details", {
      inebriety: client.inebriety,
      isDone,
    });
    return isDone;
  },
  execute: async (client, state) => {
    await client.fetchText("cafe.php", {
      method: "POST",
      query: {
        cafeid: "2",
        action: "CONSUME!",
        whichitem: "-3",
      },
    });
    log.info("Nightcap drink request completed", { inebriety: client.inebriety });
    return true;
  },
};

export const TinkerTasks = [
  DetectRollover,
  HealUp,
  UseChalk,
  OpenGiftPackages,
  Tinker,
  SpamOffChatEffects,
  ChatBeacon,
  GetWorthless,
  GetClovers,
  StockClovers,
  EatEggs,
  DrinkIPA,
  AlertSeventeen,
  UpkeepEmpathy,
  UpkeepPolka,
  FarmChalk,
  Nightcap,
];
