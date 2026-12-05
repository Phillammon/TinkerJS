import * as fs from "fs";
import { config } from "./config.js";
import { log } from "./logger.js";

export class TinkerState {
  public todayMap: Map<number, number>;
  public bankedMap: Map<number, number>;
  public lastBeacon: number;
  private craftsFile: string;

  constructor(craftsFile: string) {
    this.todayMap = new Map();
    this.bankedMap = new Map();
    this.craftsFile = craftsFile;
    this.lastBeacon = Math.floor(
      Date.now() / (1000 * config.TRADE_BEACON_DELAY),
    );
    this.load();
  }

  public rollover(): void {
    this.todayMap.clear();
    this.save();
  }

  public load(): void {
    this.bankedMap.clear();
    if (fs.existsSync(this.craftsFile)) {
      try {
        const crafts = JSON.parse(fs.readFileSync(this.craftsFile, "utf8"));
        this.bankedMap = new Map(
          Object.entries(crafts.banked).map((entry) => [
            parseInt(entry[0]),
            entry[1] as number,
          ]),
        );
        this.todayMap = new Map(
          Object.entries(crafts.daily).map((entry) => [
            parseInt(entry[0]),
            entry[1] as number,
          ]),
        );
        log.info("Loaded tinker state", {
          bankedPlayers: this.bankedMap.size,
          dailyPlayers: this.todayMap.size,
        });
      } catch (error) {
        log.error(`Failed to load tinker state from ${this.craftsFile}`, error);
      }
    } else {
      log.info(`Tinker state file does not exist yet: ${this.craftsFile}`);
    }
  }

  public save(): void {
    try {
      fs.writeFileSync(
        this.craftsFile,
        JSON.stringify(
          {
            daily: Object.fromEntries(this.todayMap.entries()),
            banked: Object.fromEntries(this.bankedMap.entries()),
          },
          null,
          2,
        ),
        "utf8",
      );
      log.debug("Saved tinker state", {
        bankedPlayers: this.bankedMap.size,
        dailyPlayers: this.todayMap.size,
      });
    } catch (error) {
      log.error(`Failed to save tinker state to ${this.craftsFile}`, error);
    }
  }
}
