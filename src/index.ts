import { Client } from "kol.js";

import { config } from "./lib/config.js";
import { loadRelevantItemsAndEffects } from "./lib/gameconstants.js";
import { TinkerTasks } from "./lib/tasks.js";
import { TinkerState } from "./lib/state.js";
import { log } from "./lib/logger.js";

const kolClient = new Client(config.KOL_USER, config.KOL_PASS);
kolClient.on("login", (player) => {
  log.info("Kol client entered logged-in state", {
    playerId: player.playerId,
  });
});
kolClient.on("logout", (player) => {
  log.warn("Kol client entered logged-out state", {
    playerId: player.playerId,
  });
});
kolClient.on("rollover", (date) => {
  log.info("Kol client detected rollover", { date: date.toISOString() });
});
log.info("Starting TinkerJS", {
  stateFile: config.STATE_FILE,
  loopDelaySeconds: config.LOOP_DELAY,
  debug: config.DEBUG,
});
const loginSucceeded = await kolClient.login();
if (!loginSucceeded) {
  log.warn("Initial Kol login failed");
} else {
  log.info("Kol login succeeded");
}
await kolClient.loadGameData();
await loadRelevantItemsAndEffects();
log.info("Loaded game data and relevant items");

let state = new TinkerState(config.STATE_FILE);
state.save();

const runTinker = async () => {
  let loopIteration = 0;
  while (true) {
    loopIteration++;
    log.debug(`Loop iteration ${loopIteration} started`);
    if (kolClient.isRollover()) {
      log.info("Rollover detected; waiting for rollover to end");
      await kolClient.waitForRolloverEnd();
      log.info("Rollover wait finished; attempting Kol login");
      const rolloverLoginSucceeded = await kolClient.login();
      if (!rolloverLoginSucceeded) {
        log.warn("Kol login after rollover failed");
      } else {
        log.info("Kol login after rollover succeeded");
      }
    }
    try {
      log.debug("Refreshing session and inventory data");
      const sessionValid = await kolClient.checkLoggedIn();
      if (!sessionValid) {
        log.warn("Kol session check failed; inventory refresh may trigger recovery", {
          rollover: kolClient.isRollover(),
        });
      }
      await kolClient.inventory.get.refresh();
      log.debug("Data refresh succeeded", {
        hp: kolClient.hp,
        adventures: kolClient.adventures,
        fullness: kolClient.fullness,
        inebriety: kolClient.inebriety,
      });
    } catch (e) {
      log.error("Data refresh failed", e);
      log.warn("Data refresh failure context", {
        rollover: kolClient.isRollover(),
      });
      await new Promise((resolve) => {
        setTimeout(resolve, 1000 * config.LOOP_DELAY);
      });
      continue;
    }

    let attemptedTask = false;
    for (let task of TinkerTasks) {
      let taskIsDone = true;
      const statusStarted = Date.now();
      try {
        taskIsDone = await task.done(kolClient, state);
        log.debug(`Status check for task ${task.name}`, {
          done: taskIsDone,
          elapsedMs: Date.now() - statusStarted,
        });
      } catch (e) {
        log.error(`Status check for task ${task.name} failed`, e);
        break;
      }
      if (!taskIsDone) {
        log.info(`Executing task: ${task.name}`, { loopIteration });
        attemptedTask = true;
        const executeStarted = Date.now();
        try {
          const result = await task.execute(kolClient, state);
          if (!result) {
            log.warn(`Execution of task ${task.name} returned false`, {
              loopIteration,
              elapsedMs: Date.now() - executeStarted,
            });
          } else {
            log.info(`Successfully executed task ${task.name}`, {
              loopIteration,
              elapsedMs: Date.now() - executeStarted,
            });
          }
        } catch (e) {
          log.error(`Execution of task ${task.name} threw an exception`, e);
        }
        break;
      }
    }

    if (!attemptedTask) {
      log.debug(`No task attempted; waiting ${config.LOOP_DELAY} seconds`, {
        loopIteration,
      });
      await new Promise((resolve) => {
        setTimeout(resolve, 1000 * config.LOOP_DELAY);
      });
    }
  }
};

await runTinker();
