import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

export const EXAMPLE_PUZZLE = {
  id: "example-001",
  name: "Example puzzle",
  source: "Hand-written test puzzle",
  groups: [
    { category: "Types of fish", level: 0, words: ["BASS", "SOLE", "PIKE", "PERCH"] },
    { category: "Things with keys", level: 1, words: ["PIANO", "MAP", "LOCK", "KEYBOARD"] },
    { category: "___BALL", level: 2, words: ["FOOT", "BASKET", "SNOW", "EYE"] },
    { category: "___FLY", level: 3, words: ["FIRE", "BUTTER", "DRAGON", "HORSE"] },
  ],
};

/** Seed the example puzzle and mock profiles once (tracked in app_meta, so deletions stick). */
export function seedIfNeeded(db: BetterSQLite3Database<typeof schema>): void {
  const done = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, "seeded")).get();
  if (done) return;
  const now = new Date().toISOString();
  db.transaction((tx) => {
    tx.insert(schema.puzzles)
      .values({ id: EXAMPLE_PUZZLE.id, name: EXAMPLE_PUZZLE.name, source: EXAMPLE_PUZZLE.source, data: JSON.stringify(EXAMPLE_PUZZLE), createdAt: now })
      .onConflictDoNothing()
      .run();
    const mock = (name: string, model: string, script: unknown) => ({
      id: randomUUID(),
      name,
      provider: "mock",
      model,
      baseUrl: null,
      apiKeyEncrypted: null,
      apiKeyHint: null,
      apiKeyEnv: null,
      temperature: null,
      maxOutputTokens: 16000,
      timeoutMs: 300000,
      extraParams: JSON.stringify({ script }),
      createdAt: now,
      updatedAt: now,
    });
    tx.insert(schema.modelProfiles)
      .values([mock("Mock solver", "mock-solver", { mode: "solver", delayMs: 700 }), mock("Mock judge", "mock-judge", { mode: "judge", verdict: "yes" })])
      .onConflictDoNothing()
      .run();
    tx.insert(schema.appMeta).values({ key: "seeded", value: now }).run();
  });
}
