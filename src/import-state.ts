import { config } from "./lib/config.js";
import { TinkerState } from "./lib/state.js";

const historicalJson = process.argv[2];
if (!historicalJson) {
  throw new Error(
    "Provide the historical JSON file path: npm run import-state -- <file>",
  );
}

const state = new TinkerState(config.DATABASE_FILE);
try {
  const importedPlayers = state.importHistoricalJson(historicalJson);
  console.log(`Imported craft state for ${importedPlayers} players.`);
} finally {
  state.close();
}
