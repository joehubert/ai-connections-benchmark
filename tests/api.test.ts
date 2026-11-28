import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDb, resetDbForTests, schema } from "@/db";
import { GameLogSchema } from "@/engine/schemas";
import { G, reply } from "./helpers";

import * as models from "@/app/api/models/route";
import * as modelById from "@/app/api/models/[id]/route";
import * as modelTest from "@/app/api/models/[id]/test/route";
import * as puzzles from "@/app/api/puzzles/route";
import * as puzzleValidate from "@/app/api/puzzles/validate/route";
import * as puzzleById from "@/app/api/puzzles/[id]/route";
import * as games from "@/app/api/games/route";
import * as gameById from "@/app/api/games/[id]/route";
import * as gameEvents from "@/app/api/games/[id]/events/route";
import * as gameLog from "@/app/api/games/[id]/log/route";
import * as gameCancel from "@/app/api/games/[id]/cancel/route";

const KEY = Buffer.alloc(32, 7).toString("base64");
const SECRET = "sk-live-SECRET-abcdefgh-WXYZ";
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "connections-test-"));
  process.env.DATABASE_PATH = path.join(dir, "test.db");
  process.env.APP_ENCRYPTION_KEY = KEY;
});
afterAll(() => {
  resetDbForTests();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  process.env.APP_ENCRYPTION_KEY = KEY;
});

const url = (p: string) => `http://localhost${p}`;
const req = (p: string, method = "GET", body?: unknown) =>
  new Request(url(p), { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function call(res: Promise<Response> | Response) {
  const r = await res;
  return { status: r.status, headers: r.headers, body: await r.json() };
}

async function profileId(name: string): Promise<string> {
  const { body } = await call(models.GET());
  return body.models.find((m: { name: string }) => m.name === name).id;
}

async function createMock(name: string, script: unknown) {
  const r = await call(models.POST(req("/api/models", "POST", { name, provider: "mock", model: "mock", extraParams: { script } })));
  expect(r.status).toBe(201);
  return r.body.id as string;
}

describe("seed data", () => {
  it("has the example puzzle and mock profiles", async () => {
    const p = await call(puzzles.GET());
    expect(p.body.puzzles.map((x: { id: string }) => x.id)).toContain("example-001");
    const m = await call(models.GET());
    expect(m.body.models.map((x: { name: string }) => x.name).sort()).toEqual(["Mock judge", "Mock solver"]);
  });
});

describe("models API", () => {
  it("stores keys encrypted and never returns them", async () => {
    const r = await call(models.POST(req("/api/models", "POST", { name: "OpenAI test", provider: "openai", model: "gpt-x", apiKey: SECRET, temperature: 0 })));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ apiKeySet: true, apiKeyHint: "••••WXYZ", maxOutputTokens: 16000, timeoutMs: 300000 });
    expect(JSON.stringify(r.body)).not.toContain(SECRET);
    const row = getDb().select().from(schema.modelProfiles).all().find((x) => x.name === "OpenAI test")!;
    expect(row.apiKeyEncrypted).toMatch(/^v1:/);
    expect(row.apiKeyEncrypted).not.toContain(SECRET);
    const list = await call(models.GET());
    expect(JSON.stringify(list.body)).not.toContain(SECRET);

    // PUT without apiKey keeps it; null clears it.
    const kept = await call(modelById.PUT(req("", "PUT", { model: "gpt-y" }), ctx(r.body.id)));
    expect(kept.body).toMatchObject({ model: "gpt-y", apiKeySet: true });
    const cleared = await call(modelById.PUT(req("", "PUT", { apiKey: null, apiKeyEnv: "OPENAI_API_KEY" }), ctx(r.body.id)));
    expect(cleared.body).toMatchObject({ apiKeySet: false, apiKeyEnv: "OPENAI_API_KEY" });
  });

  it("refuses to store apiKey without APP_ENCRYPTION_KEY but allows apiKeyEnv", async () => {
    delete process.env.APP_ENCRYPTION_KEY;
    const bad = await call(models.POST(req("/api/models", "POST", { name: "No enc", provider: "anthropic", model: "claude-opus-5-5", apiKey: SECRET })));
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/APP_ENCRYPTION_KEY/);
    const ok = await call(models.POST(req("/api/models", "POST", { name: "Env key", provider: "anthropic", model: "claude-opus-5-5", apiKeyEnv: "ANTHROPIC_API_KEY" })));
    expect(ok.status).toBe(201);
  });

  it("validates provider rules", async () => {
    const noUrl = await call(models.POST(req("/api/models", "POST", { name: "Local", provider: "openai_compatible", model: "llama" })));
    expect(noUrl.status).toBe(400);
    expect(noUrl.body.error.message).toMatch(/baseUrl/);
    const noKey = await call(models.POST(req("/api/models", "POST", { name: "Gem", provider: "google", model: "gemini" })));
    expect(noKey.status).toBe(400);
    const badProvider = await call(models.POST(req("/api/models", "POST", { name: "X", provider: "nope", model: "m" })));
    expect(badProvider.status).toBe(400);
    expect(badProvider.body.error.code).toBe("validation_error");
    const dup = await call(models.POST(req("/api/models", "POST", { name: "Mock solver", provider: "mock" })));
    expect(dup.status).toBe(409);
    const local = await call(models.POST(req("/api/models", "POST", { name: "Ollama", provider: "openai_compatible", model: "llama", baseUrl: "http://localhost:11434/v1" })));
    expect(local.status).toBe(201);
  });

  it("applies Jev defaults", async () => {
    const r = await call(models.POST(req("/api/models", "POST", { name: "Jev", provider: "typesafe", apiKeyEnv: "TYPESAFE_API_KEY", temperature: 0.5 })));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ model: "jev-latest", baseUrl: "https://api.typesafe.ai", temperature: null });
  });

  it("applies Gemini / OpenAI decision defaults", async () => {
    const g = await call(models.POST(req("/api/models", "POST", { name: "Gemini Decision", provider: "google_decision", apiKeyEnv: "GEMINI_API_KEY" })));
    expect(g.body).toMatchObject({ model: "gemini-decision-1", baseUrl: "https://generativelanguage.googleapis.com/v1beta", temperature: null });
    const o = await call(models.POST(req("/api/models", "POST", { name: "OpenAI Decisions", provider: "openai_decision", apiKeyEnv: "OPENAI_API_KEY" })));
    expect(o.body).toMatchObject({ model: "gpt-6-luna", baseUrl: "https://api.openai.com/v1" });
  });

  it("validates the custom decision spec", async () => {
    const bad = await call(models.POST(req("/api/models", "POST", { name: "Custom bad", provider: "decision_custom", apiKeyEnv: "X_KEY" })));
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/decisionSpec/);
    const spec = { url: "https://x.example/decide", auth: { header: "X-Key" }, body: { q: "$instructions" }, response: { choice: "verdict" } };
    const ok = await call(models.POST(req("/api/models", "POST", { name: "Custom ok", provider: "decision_custom", apiKeyEnv: "X_KEY", extraParams: { decisionSpec: spec } })));
    expect(ok.status).toBe(201);
    expect(ok.body.extraParams.decisionSpec).toEqual(spec);
  });

  it("tests a mock profile, and reports a missing env key", async () => {
    const t = await call(modelTest.POST(req("", "POST"), ctx(await profileId("Mock judge"))));
    expect(t.body).toMatchObject({ ok: true });
    expect(t.body.reply).toMatch(/verdict/);
    delete process.env.TYPESAFE_API_KEY;
    const j = await call(modelTest.POST(req("", "POST"), ctx(await profileId("Jev"))));
    expect(j.body.ok).toBe(false);
    expect(j.body.error.message).toMatch(/TYPESAFE_API_KEY is not set/);
  });

  it("404s unknown ids", async () => {
    const r = await call(modelById.GET(req(""), ctx("nope")));
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("not_found");
  });
});

describe("puzzles API", () => {
  const good = (id: string) => ({
    id,
    name: id,
    groups: [
      { category: "A", level: 0, words: ["A1", "A2", "A3", "A4"] },
      { category: "B", level: 0, words: ["B1", "B2", "B3", "B4"] },
      { category: "C", words: ["C1", "C2", "C3", "C4"] },
      { category: "D", level: 3, words: ["D1", "D2", "D3", "D4"] },
    ],
  });

  it("accepts an array with per-puzzle results", async () => {
    const bad = { ...good("bad"), groups: good("bad").groups.slice(0, 3) };
    const r = await call(puzzles.POST(req("/api/puzzles", "POST", [good("p1"), bad, good("p1")])));
    expect(r.status).toBe(201);
    expect(r.body.created).toBe(1);
    expect(r.body.results[0]).toMatchObject({ ok: true, id: "p1" });
    expect(r.body.results[0].warnings[0]).toMatch(/Level 0/);
    expect(r.body.results[1].ok).toBe(false);
    expect(r.body.results[1].errors[0]).toMatch(/exactly 4 groups/);
    expect(r.body.results[2].errors[0]).toMatch(/already exists/);
    const got = await call(puzzleById.GET(req(""), ctx("p1")));
    expect(got.body.groups[2].level).toBeNull();
  });

  it("validates without saving", async () => {
    const r = await call(puzzleValidate.POST(req("", "POST", good("never-saved"))));
    expect(r.body.results[0].ok).toBe(true);
    expect((await call(puzzleById.GET(req(""), ctx("never-saved")))).status).toBe(404);
  });

  it("edits a puzzle in place, keeping its id", async () => {
    await call(puzzles.POST(req("", "POST", good("p-edit"))));
    const edited = { ...good("p-edit"), name: "Renamed", groups: good("p-edit").groups.map((g, i) => ({ ...g, level: i, words: g.words.map((w) => `${w}x`) })) };
    const r = await call(puzzleById.PUT(req("", "PUT", edited), ctx("p-edit")));
    expect(r.status).toBe(200);
    const got = await call(puzzleById.GET(req(""), ctx("p-edit")));
    expect(got.body.name).toBe("Renamed");
    expect(got.body.groups[0].words[0]).toBe("A1x");
    // body without an id edits the addressed puzzle
    const { id: _id, ...noId } = edited;
    expect((await call(puzzleById.PUT(req("", "PUT", noId), ctx("p-edit")))).status).toBe(200);
    // invalid content and unknown puzzle are rejected
    expect((await call(puzzleById.PUT(req("", "PUT", { ...edited, groups: edited.groups.slice(1) }), ctx("p-edit")))).status).toBe(400);
    expect((await call(puzzleById.PUT(req("", "PUT", edited), ctx("nope")))).status).toBe(404);
    expect((await call(puzzleById.GET(req(""), ctx("p-edit")))).body.name).toBe("Renamed");
  });

  it("changes a puzzle's id, rejecting collisions", async () => {
    await call(puzzles.POST(req("", "POST", [good("p-old"), good("p-taken")])));
    expect((await call(puzzleById.PUT(req("", "PUT", good("p-taken")), ctx("p-old")))).status).toBe(409);
    const r = await call(puzzleById.PUT(req("", "PUT", { ...good("p-new"), name: "Moved" }), ctx("p-old")));
    expect(r.status).toBe(200);
    expect(r.body.puzzle.id).toBe("p-new");
    expect((await call(puzzleById.GET(req(""), ctx("p-old")))).status).toBe(404);
    expect((await call(puzzleById.GET(req(""), ctx("p-new")))).body.name).toBe("Moved");
  });

  it("deletes unused puzzles; 409 when used by a game", async () => {
    await call(puzzles.POST(req("", "POST", good("p-del"))));
    expect((await call(puzzleById.DELETE(req(""), ctx("p-del")))).status).toBe(200);
    // example-001 gets used by games below; start one here to be sure.
    const g = await call(
      games.POST(req("/api/games?wait=true", "POST", { puzzleId: "example-001", playerProfileId: await profileId("Mock judge"), judgeProfileId: await profileId("Mock judge"), maxMistakes: 1, maxInvalidRetries: 0 })),
    );
    expect(g.status).toBe(200);
    expect((await call(puzzleById.DELETE(req(""), ctx("example-001")))).status).toBe(409);
  });
});

describe("games API", () => {
  it("deletes a finished game with its events; unknown id is 404", async () => {
    const r = await call(games.POST(req("/api/games?wait=true", "POST", { puzzleId: "example-001", playerProfileId: await profileId("Mock solver"), judgeProfileId: await profileId("Mock judge") })));
    const id = r.body.gameId;
    expect(id).toBeTruthy();
    expect((await call(gameById.DELETE(req("", "DELETE"), ctx(id)))).status).toBe(200);
    expect((await call(gameById.GET(req(""), ctx(id)))).status).toBe(404);
    expect((await call(gameById.DELETE(req("", "DELETE"), ctx(id)))).status).toBe(404);
  });

  it("runs a full game with ?wait=true and returns a section 11 log with no secrets", async () => {
    const playerProfileId = await profileId("Mock solver");
    const judgeProfileId = await profileId("Mock judge");
    const r = await call(games.POST(req("/api/games?wait=true", "POST", { puzzleId: "example-001", playerProfileId, judgeProfileId, seed: 42 })));
    expect(r.status).toBe(200);
    const parsed = GameLogSchema.safeParse(r.body);
    if (!parsed.success) console.error(parsed.error.issues);
    expect(parsed.success).toBe(true);
    expect(r.body).toMatchObject({ status: "won", config: { seed: 42, maxMistakes: 10, maxInvalidRetries: 2, conversationMode: "history" } });
    expect(r.body.summary).toMatchObject({ groupsSolved: 4, connectionsCorrect: 4, mistakesMade: 0 });
    expect(r.body.summary.howSolved).toMatchObject({ usedWebSearch: false, description: expect.stringMatching(/did not search the web/) });
    expect(r.body.playerModel.name).toBe("Mock solver");
    expect(r.body.playerModel.extraParams.script.puzzle).toBeUndefined(); // injected puzzle never reaches the snapshot

    // Same through GET /log, with download header.
    const l = await call(gameLog.GET(req(`/api/games/${r.body.gameId}/log?download=1`), ctx(r.body.gameId)));
    expect(l.headers.get("content-disposition")).toBe(`attachment; filename="game-${r.body.gameId}.json"`);
    expect(l.body.summary).toEqual(r.body.summary);
    expect(l.body.turns).toEqual(r.body.turns);
  });

  it("keeps API keys out of snapshots, events and logs", async () => {
    // Judge profile with a stored key (mock never sends it anywhere).
    const id = await createMock("Keyed judge", { mode: "judge", verdict: "no" });
    const put = await call(modelById.PUT(req("", "PUT", { apiKey: SECRET }), ctx(id)));
    expect(put.body.apiKeySet).toBe(true);
    const r = await call(games.POST(req("/api/games?wait=true", "POST", { puzzleId: "example-001", playerProfileId: await profileId("Mock solver"), judgeProfileId: id })));
    expect(r.body.summary.connectionsCorrect).toBe(0);
    const dump = JSON.stringify([
      r.body,
      getDb().select().from(schema.games).all(),
      getDb().select().from(schema.gameEvents).all(),
      (await call(gameById.GET(req(""), ctx(r.body.gameId)))).body,
    ]);
    expect(dump).not.toContain(SECRET);
    expect(dump).not.toContain("SECRET-abcdefgh");
  });

  it("12. rejects a typesafe profile as the player (400)", async () => {
    const r = await call(games.POST(req("/api/games", "POST", { puzzleId: "example-001", playerProfileId: await profileId("Jev"), judgeProfileId: await profileId("Mock judge") })));
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/judge/);
  });

  it("validates game configs", async () => {
    const pid = await profileId("Mock solver");
    const both = await call(games.POST(req("/api/games", "POST", { puzzleId: "example-001", puzzle: {}, playerProfileId: pid, judgeProfileId: pid })));
    expect(both.status).toBe(400);
    const badMax = await call(games.POST(req("/api/games", "POST", { puzzleId: "example-001", playerProfileId: pid, judgeProfileId: pid, maxMistakes: 0 })));
    expect(badMax.status).toBe(400);
    const missing = await call(games.POST(req("/api/games", "POST", { puzzleId: "nope", playerProfileId: pid, judgeProfileId: pid })));
    expect(missing.status).toBe(404);
    const badJson = await call(games.POST(new Request(url("/api/games"), { method: "POST", body: "{" })));
    expect(badJson.body.error.code).toBe("invalid_json");
  });

  it("accepts an inline puzzle and stores it", async () => {
    const pid = await profileId("Mock solver");
    const puzzle = {
      id: "inline-1",
      groups: [
        { category: "W", words: ["W1", "W2", "W3", "W4"] },
        { category: "X", words: ["X1", "X2", "X3", "X4"] },
        { category: "Y", words: ["Y1", "Y2", "Y3", "Y4"] },
        { category: "Z", words: ["Z1", "Z2", "Z3", "Z4"] },
      ],
    };
    const r = await call(games.POST(req("/api/games?wait=true", "POST", { puzzle, playerProfileId: pid, judgeProfileId: await profileId("Mock judge") })));
    expect(r.body.status).toBe("won");
    expect((await call(puzzleById.GET(req(""), ctx("inline-1")))).status).toBe(200);
    const invalid = await call(games.POST(req("/api/games", "POST", { puzzle: { groups: [] }, playerProfileId: pid, judgeProfileId: pid })));
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.details.errors[0]).toMatch(/exactly 4 groups/);
  });

  it("runs in the background (202), streams events, shows a live view, and can be cancelled", async () => {
    const slow = await createMock("Slow scripted", { mode: "scripted", delayMs: 150, responses: ["oops", reply(G.fish), reply(G.keys), reply(G.ball), reply(G.fly)] });
    const start = await call(games.POST(req("/api/games", "POST", { puzzleId: "example-001", playerProfileId: slow, judgeProfileId: await profileId("Mock judge") })));
    expect(start.status).toBe(202);
    expect(start.body.status).toBe("running");
    const id = start.body.gameId;

    await new Promise((r) => setTimeout(r, 400));
    const ev = await call(gameEvents.GET(req(`/api/games/${id}/events?after=0`), ctx(id)));
    expect(ev.body.events[0]).toMatchObject({ seq: 1, type: "game_started" });
    expect(ev.body.events.map((e: { type: string }) => e.type)).toContain("attempt_completed");
    const after = await call(gameEvents.GET(req(`/api/games/${id}/events?after=2`), ctx(id)));
    expect(after.body.events[0].seq).toBe(3);

    const view = await call(gameById.GET(req(""), ctx(id)));
    expect(view.body.status).toBe("running");
    expect(view.body.answers).toBeNull();
    expect(view.body.turns[0].attempts[0].outcome).toBe("invalid");
    expect(view.body.board.remainingTiles.length).toBeGreaterThan(0);

    const partial = await call(gameLog.GET(req(""), ctx(id)));
    expect(partial.body.status).toBe("running");
    expect(partial.body.summary.invalidReplies).toBe(1);

    const c = await call(gameCancel.POST(req("", "POST"), ctx(id)));
    expect(c.body.status).toBe("cancelled");
    const final = await call(gameById.GET(req(""), ctx(id)));
    expect(final.body.status).toBe("cancelled");
    expect(final.body.answers).toHaveLength(4);
    const again = await call(gameCancel.POST(req("", "POST"), ctx(id)));
    expect(again.status).toBe(409);

    const list = await call(games.GET(req("/api/games?status=cancelled&limit=5")));
    expect(list.body.games.map((x: { id: string }) => x.id)).toContain(id);
    expect(list.body.games[0]).toMatchObject({ playerName: "Slow scripted", puzzleName: "Example puzzle" });
    expect(list.body.games[0].summary).not.toBeNull();
  });

  it("lists newest first with paging", async () => {
    const all = await call(games.GET(req("/api/games?limit=2&offset=0")));
    expect(all.body.games).toHaveLength(2);
    expect(all.body.total).toBeGreaterThan(2);
    const [a, b] = all.body.games;
    expect(a.createdAt >= b.createdAt).toBe(true);
  });

  it("marks running games interrupted on restart", async () => {
    const slow = await createMock("Very slow", { mode: "scripted", delayMs: 5000, responses: [reply(G.fish)] });
    const start = await call(games.POST(req("/api/games", "POST", { puzzleId: "example-001", playerProfileId: slow, judgeProfileId: slow })));
    const id = start.body.gameId;
    // Simulate a crash: forget the in-memory runner and reopen the DB.
    const { db } = { db: getDb() };
    expect(db.select().from(schema.games).all().find((g) => g.id === id)?.status).toBe("running");
    resetDbForTests();
    getDb();
    const view = await call(gameById.GET(req(""), ctx(id)));
    expect(view.body.status).toBe("interrupted");
    expect(view.body.endedAt).not.toBeNull();
    await call(gameCancel.POST(req("", "POST"), ctx(id))); // stop the orphaned task
  });
});
