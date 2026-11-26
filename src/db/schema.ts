import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const modelProfiles = sqliteTable("model_profiles", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  baseUrl: text("base_url"),
  apiKeyEncrypted: text("api_key_encrypted"),
  apiKeyHint: text("api_key_hint"), // last 4 characters, for display
  apiKeyEnv: text("api_key_env"),
  temperature: real("temperature"),
  maxOutputTokens: integer("max_output_tokens").notNull(),
  timeoutMs: integer("timeout_ms").notNull(),
  extraParams: text("extra_params").notNull().default("{}"), // JSON
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const puzzles = sqliteTable("puzzles", {
  id: text("id").primaryKey(),
  name: text("name"),
  source: text("source"),
  data: text("data").notNull(), // JSON, the validated puzzle
  createdAt: text("created_at").notNull(),
});

export const games = sqliteTable(
  "games",
  {
    id: text("id").primaryKey(),
    status: text("status").notNull(),
    puzzleId: text("puzzle_id")
      .notNull()
      .references(() => puzzles.id),
    playerProfileId: text("player_profile_id"), // profiles may be deleted; snapshots remain
    judgeProfileId: text("judge_profile_id"),
    config: text("config").notNull(), // JSON
    puzzleSnapshot: text("puzzle_snapshot").notNull(), // JSON
    playerProfileSnapshot: text("player_profile_snapshot").notNull(), // JSON, no key
    judgeProfileSnapshot: text("judge_profile_snapshot").notNull(), // JSON, no key
    seed: integer("seed").notNull(),
    initialBoard: text("initial_board").notNull(), // JSON
    summary: text("summary"), // JSON, null until finished
    error: text("error"), // JSON
    startedAt: text("started_at"),
    endedAt: text("ended_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("games_status_idx").on(t.status), index("games_created_idx").on(t.createdAt)],
);

export const gameEvents = sqliteTable(
  "game_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    seq: integer("seq").notNull(),
    type: text("type").notNull(),
    payload: text("payload").notNull(), // JSON
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("game_events_game_seq_idx").on(t.gameId, t.seq)],
);

export const appMeta = sqliteTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
