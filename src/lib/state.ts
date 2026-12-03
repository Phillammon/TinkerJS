import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

import { config } from "./config.js";
import { log } from "./logger.js";

type HistoricalCrafts = {
  daily: Record<string, number>;
  banked: Record<string, number>;
};

const parseHistoricalCrafts = (value: unknown): HistoricalCrafts => {
  if (!value || typeof value !== "object") {
    throw new Error("Historical state must be a JSON object.");
  }

  const record = value as Record<string, unknown>;
  const parseCraftMap = (map: unknown, name: string) => {
    if (!map || typeof map !== "object" || Array.isArray(map)) {
      throw new Error(`Historical state must contain a "${name}" object.`);
    }

    return Object.fromEntries(
      Object.entries(map).map(([playerId, crafts]) => {
        if (
          !/^[1-9]\d*$/.test(playerId) ||
          !Number.isSafeInteger(Number(playerId)) ||
          typeof crafts !== "number" ||
          !Number.isSafeInteger(crafts) ||
          crafts < 0
        ) {
          throw new Error(`Invalid ${name} craft entry for player ${playerId}.`);
        }
        return [playerId, crafts];
      }),
    ) as Record<string, number>;
  };

  return {
    daily: parseCraftMap(record.daily, "daily"),
    banked: parseCraftMap(record.banked, "banked"),
  };
};

export class TinkerState {
  private readonly database: Database.Database;

  constructor(databaseFile: string) {
    if (databaseFile !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(databaseFile)), {
        recursive: true,
      });
    }

    this.database = new Database(databaseFile);
    this.database.pragma("journal_mode = WAL");
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS player_state (
        player_id INTEGER PRIMARY KEY,
        daily_crafts INTEGER,
        banked_crafts INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    this.database
      .prepare(
        "INSERT OR IGNORE INTO settings (key, value) VALUES ('last_beacon', ?)",
      )
      .run(
        String(Math.floor(Date.now() / (1000 * config.TRADE_BEACON_DELAY))),
      );
    log.info("Initialized tinker database", { databaseFile });
  }

  public getDailyCrafts(playerId: number): number {
    const state = this.database
      .prepare("SELECT daily_crafts FROM player_state WHERE player_id = ?")
      .get(playerId) as { daily_crafts: number | null } | undefined;
    return state?.daily_crafts ?? config.DAILY_FREE_CRAFTS;
  }

  public getBankedCrafts(playerId: number): number {
    const state = this.database
      .prepare("SELECT banked_crafts FROM player_state WHERE player_id = ?")
      .get(playerId) as { banked_crafts: number } | undefined;
    return state?.banked_crafts ?? 0;
  }

  public addBankedCrafts(playerId: number, crafts: number): number {
    this.database
      .prepare(
        `INSERT INTO player_state (player_id, banked_crafts)
         VALUES (?, ?)
         ON CONFLICT(player_id) DO UPDATE
         SET banked_crafts = banked_crafts + excluded.banked_crafts`,
      )
      .run(playerId, crafts);
    const bankedCrafts = this.getBankedCrafts(playerId);
    log.debug("Added banked crafts", { playerId, crafts, bankedCrafts });
    return bankedCrafts;
  }

  public spendCrafts(
    playerId: number,
    dailyCrafts: number,
    bankedCrafts: number,
  ): void {
    this.database
      .prepare(
        `INSERT INTO player_state (player_id, daily_crafts, banked_crafts)
         VALUES (?, ?, ?)
         ON CONFLICT(player_id) DO UPDATE SET
           daily_crafts = COALESCE(player_state.daily_crafts, ?) - ?,
           banked_crafts = player_state.banked_crafts - ?`,
      )
      .run(
        playerId,
        config.DAILY_FREE_CRAFTS - dailyCrafts,
        -bankedCrafts,
        config.DAILY_FREE_CRAFTS,
        dailyCrafts,
        bankedCrafts,
      );
    log.debug("Spent crafts", { playerId, dailyCrafts, bankedCrafts });
  }

  public get lastBeacon(): number {
    const setting = this.database
      .prepare("SELECT value FROM settings WHERE key = 'last_beacon'")
      .get() as { value: string } | undefined;
    if (!setting) {
      throw new Error("The last beacon setting is missing from the database.");
    }
    return Number(setting.value);
  }

  public set lastBeacon(value: number) {
    this.database
      .prepare(
        "INSERT INTO settings (key, value) VALUES ('last_beacon', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(String(value));
    log.debug("Updated last beacon setting", { value });
  }

  public rollover(): void {
    const result = this.database
      .prepare("UPDATE player_state SET daily_crafts = NULL")
      .run();
    log.info("Reset daily craft counts for rollover", {
      affectedPlayers: result.changes,
    });
  }

  public importHistoricalJson(filePath: string): number {
    const historicalState = parseHistoricalCrafts(
      JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown,
    );
    const playerIds = new Set([
      ...Object.keys(historicalState.daily),
      ...Object.keys(historicalState.banked),
    ]);
    const importState = this.database.transaction(() => {
      this.database.prepare("DELETE FROM player_state").run();
      const insert = this.database.prepare(
        "INSERT INTO player_state (player_id, daily_crafts, banked_crafts) VALUES (?, ?, ?)",
      );
      for (const playerId of playerIds) {
        insert.run(
          Number(playerId),
          historicalState.daily[playerId] ?? null,
          historicalState.banked[playerId] ?? 0,
        );
      }
    });
    importState();
    log.info("Imported historical craft state", {
      filePath,
      players: playerIds.size,
    });
    return playerIds.size;
  }

  public close(): void {
    this.database.close();
  }
}
