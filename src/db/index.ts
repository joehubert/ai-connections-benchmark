import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { mkdirSync } from "node:fs";
import path from "node:path";
import * as schema from "./schema";
import { seedIfNeeded } from "./seed";

export type Db = BetterSQLite3Database<typeof schema>;

interface DbHolder {
  db: Db;
  sqlite: Database.Database;
}

const g = globalThis as unknown as { __connectionsDb?: DbHolder };

export function databasePath(): string {
  return process.env.DATABASE_PATH || "./data/app.db";
}

/** Open (and migrate) a database. Exported for tests; the app uses getDb(). */
export function openDb(file: string): DbHolder {
  if (file !== ":memory:") mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  return { db, sqlite };
}

/**
 * The process-wide database. First use in a process counts as "server start":
 * any game left running or pending by a previous process is marked interrupted (3.2),
 * and the example data is seeded on first run (8.3).
 */
export function getDb(): Db {
  if (!g.__connectionsDb) {
    const holder = openDb(databasePath());
    const now = new Date().toISOString();
    holder.sqlite
      .prepare("UPDATE games SET status = 'interrupted', ended_at = ? WHERE status IN ('running', 'pending')")
      .run(now);
    seedIfNeeded(holder.db);
    g.__connectionsDb = holder;
  }
  return g.__connectionsDb.db;
}

/** Tests: drop the cached connection so the next getDb() opens DATABASE_PATH afresh. */
export function resetDbForTests(): void {
  g.__connectionsDb?.sqlite.close();
  g.__connectionsDb = undefined;
}

export { schema };
