import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gt } from "drizzle-orm";
import { createAdapter, createJudgeAdapter } from "@/adapters";
import { readPromptFile } from "@/adapters/prompt-files";
import { getDb, schema } from "@/db";
import { runGame, validateGameConfig } from "@/engine/game";
import { assembleLog } from "@/engine/log";
import { normalizeWord } from "@/engine/puzzle";
import { isJudgeOnly } from "@/engine/providers";
import { GameConfigInputSchema, GameSummarySchema, ProfileSnapshotSchema, PuzzleSchema } from "@/engine/schemas";
import { randomSeed, seededShuffle } from "@/engine/shuffle";
import { FINISHED_STATUSES, levelToColor } from "@/engine/types";
import type { GameConfig, GameEvent, GameLog, GameStatus, Puzzle, ResolvedModelProfile } from "@/engine/types";
import { ApiError, notFound } from "./errors";
import { getProfileRow, resolveProfile, snapshotOf } from "./profiles";
import { getPuzzle, storeInlinePuzzle } from "./puzzles";

type GameRow = typeof schema.games.$inferSelect;

interface RunningGame {
  controller: AbortController;
  done: Promise<GameLog>;
}
const g = globalThis as unknown as { __runningGames?: Map<string, RunningGame> };
const running = (g.__runningGames ??= new Map());

function envInt(name: string, fallback: number, min: number): number {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v >= min ? v : fallback;
}

export function gameDefaults() {
  return {
    maxMistakes: envInt("DEFAULT_MAX_MISTAKES", 10, 1),
    maxInvalidRetries: envInt("DEFAULT_MAX_INVALID_RETRIES", 2, 0),
    conversationMode: "history" as const,
  };
}

/** Give a mock solver with no puzzle of its own the game's puzzle (see README "Decisions"). */
function withSolverPuzzle(p: ResolvedModelProfile, puzzle: Puzzle): ResolvedModelProfile {
  const script = p.extraParams.script as { mode?: string; puzzle?: unknown } | undefined;
  if (p.provider !== "mock" || script?.mode !== "solver" || script.puzzle) return p;
  return { ...p, extraParams: { ...p.extraParams, script: { ...script, puzzle } } };
}

function writeEvent(gameId: string, seq: number, e: GameEvent): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.insert(schema.gameEvents).values({ gameId, seq, type: e.type, payload: JSON.stringify(e.payload), createdAt: now }).run();
  if (e.type === "game_started") {
    db.update(schema.games).set({ status: "running", startedAt: e.payload.startedAt }).where(eq(schema.games.id, gameId)).run();
  }
}

function finishRow(gameId: string, log: GameLog): void {
  getDb()
    .update(schema.games)
    .set({
      status: log.status,
      endedAt: log.endedAt,
      summary: JSON.stringify(log.summary),
      error: log.error ? JSON.stringify(log.error) : null,
    })
    .where(eq(schema.games.id, gameId))
    .run();
}

export interface StartedGame {
  gameId: string;
  status: GameStatus;
  done: Promise<GameLog>;
}

/** Validate a 6.1 config, snapshot everything, and start the game in the background. */
export function startGame(body: unknown): StartedGame {
  const input = GameConfigInputSchema.parse(body);
  const defaults = gameDefaults();

  const playerRow = getProfileRow(input.playerProfileId);
  const judgeRow = getProfileRow(input.judgeProfileId);
  if (isJudgeOnly(playerRow.provider)) {
    throw new ApiError(400, "invalid_player", `A ${playerRow.provider} (decision model) profile can only be used as the judge, not as playerProfileId`);
  }
  const puzzle = input.puzzleId ? getPuzzle(input.puzzleId) : storeInlinePuzzle(input.puzzle);

  const seed = input.seed ?? randomSeed();
  const gameId = randomUUID();
  const config: GameConfig = {
    gameId,
    puzzle,
    playerProfile: snapshotOf(playerRow),
    judgeProfile: snapshotOf(judgeRow),
    maxMistakes: input.maxMistakes ?? defaults.maxMistakes,
    maxInvalidRetries: input.maxInvalidRetries ?? defaults.maxInvalidRetries,
    conversationMode: input.conversationMode ?? defaults.conversationMode,
    seed,
  };
  try {
    validateGameConfig(config);
  } catch (e) {
    throw new ApiError(400, "validation_error", (e as Error).message);
  }

  // Build adapters up front so configuration problems are reported as 400s.
  const playerGuide = readPromptFile("player_guide.md");
  let player, judge;
  try {
    player = createAdapter(withSolverPuzzle(resolveProfile(playerRow), puzzle));
    judge = createJudgeAdapter(resolveProfile(judgeRow));
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(400, "adapter_error", (e as Error).message);
  }

  const now = new Date().toISOString();
  getDb()
    .insert(schema.games)
    .values({
      id: gameId,
      status: "pending",
      puzzleId: puzzle.id,
      playerProfileId: playerRow.id,
      judgeProfileId: judgeRow.id,
      config: JSON.stringify({
        puzzleId: puzzle.id,
        playerProfileId: playerRow.id,
        judgeProfileId: judgeRow.id,
        maxMistakes: config.maxMistakes,
        maxInvalidRetries: config.maxInvalidRetries,
        conversationMode: config.conversationMode,
        seed,
      }),
      puzzleSnapshot: JSON.stringify(puzzle),
      playerProfileSnapshot: JSON.stringify(config.playerProfile),
      judgeProfileSnapshot: JSON.stringify(config.judgeProfile),
      seed,
      initialBoard: JSON.stringify(seededShuffle(puzzle.groups.flatMap((x) => x.words), seed)),
      createdAt: now,
    })
    .run();

  const controller = new AbortController();
  let seq = 0;
  const done = runGame(config, {
    player,
    judge,
    playerGuide,
    signal: controller.signal,
    onEvent: (e) => writeEvent(gameId, ++seq, e),
  })
    .then((log) => {
      finishRow(gameId, log);
      return log;
    })
    .catch((e: unknown) => {
      // Only reachable if persistence itself failed; record what we can.
      const error = { kind: "internal", message: e instanceof Error ? e.message : String(e), providerStatus: null };
      getDb()
        .update(schema.games)
        .set({ status: "error", endedAt: new Date().toISOString(), error: JSON.stringify(error) })
        .where(eq(schema.games.id, gameId))
        .run();
      return getGameLog(gameId);
    })
    .finally(() => running.delete(gameId));
  running.set(gameId, { controller, done });
  return { gameId, status: "running", done };
}

function getRow(id: string): GameRow {
  const r = getDb().select().from(schema.games).where(eq(schema.games.id, id)).get();
  if (!r) throw notFound("Game", id);
  return r;
}

function loadEvents(gameId: string, afterSeq = 0) {
  return getDb()
    .select()
    .from(schema.gameEvents)
    .where(and(eq(schema.gameEvents.gameId, gameId), gt(schema.gameEvents.seq, afterSeq)))
    .orderBy(asc(schema.gameEvents.seq))
    .all();
}

/** Full game log (section 11), assembled from games + game_events. Partial while running. */
export function getGameLog(id: string): GameLog {
  const row = getRow(id);
  const events = loadEvents(id).map((e) => ({ type: e.type, payload: JSON.parse(e.payload) }) as GameEvent);
  if (!events.some((e) => e.type === "game_started")) {
    throw new ApiError(409, "not_started", `Game "${id}" has not started yet`);
  }
  const log = assembleLog(events, { endedAtOverride: row.endedAt });
  // Games cut off by a restart have no terminal event; the row knows.
  if (log.status === "running" && row.status !== "running") log.status = row.status as GameStatus;
  if (log.endedAt && log.durationMs === null) log.durationMs = Date.parse(log.endedAt) - Date.parse(log.startedAt);
  return log;
}

export function getGameEvents(id: string, afterSeq: number) {
  const row = getRow(id);
  return {
    gameId: id,
    status: row.status,
    events: loadEvents(id, afterSeq).map((e) => ({ seq: e.seq, type: e.type, payload: JSON.parse(e.payload), createdAt: e.createdAt })),
  };
}

/** Current game view for the UI (section 10). */
export function getGameView(id: string) {
  const row = getRow(id);
  const log = getGameLog(id);
  const finished = (FINISHED_STATUSES as string[]).includes(log.status);
  const solvedGroups = log.turns
    .filter((t) => t.guess?.result === "correct" && t.guess.matchedGroup)
    .map((t) => {
      const group = log.puzzle.groups.find((pg) => pg.category === t.guess!.matchedGroup!.category)!;
      return { category: group.category, level: group.level, color: levelToColor(group.level), words: group.words };
    });
  const solvedNorms = new Set(solvedGroups.flatMap((sg) => sg.words.map(normalizeWord)));
  const lastSeq = getDb().select({ n: count() }).from(schema.gameEvents).where(eq(schema.gameEvents.gameId, id)).get()?.n ?? 0;
  return {
    id: row.id,
    status: log.status,
    finished,
    puzzle: { id: log.puzzle.id, name: log.puzzle.name, source: log.puzzle.source },
    player: { profileId: log.playerModel.profileId, name: log.playerModel.name, provider: log.playerModel.provider, model: log.playerModel.model },
    judge: { profileId: log.judgeModel.profileId, name: log.judgeModel.name, provider: log.judgeModel.provider, model: log.judgeModel.model },
    config: JSON.parse(row.config),
    seed: log.config.seed,
    maxMistakes: log.config.maxMistakes,
    startedAt: log.startedAt,
    endedAt: log.endedAt,
    durationMs: log.durationMs,
    board: { remainingTiles: log.initialBoard.filter((w) => !solvedNorms.has(normalizeWord(w))), solvedGroups },
    mistakesMade: log.summary.mistakesMade,
    turns: log.turns.map((t) => ({ ...t, attempts: t.attempts.map(({ raw: _raw, ...a }) => a) })),
    summary: log.summary,
    debrief: log.debrief,
    // The answer grid is only revealed once the game is over.
    answers: finished ? log.puzzle.groups.map((pg) => ({ ...pg, color: levelToColor(pg.level) })) : null,
    error: log.error,
    lastSeq,
  };
}

export function listGames(opts: { status?: string | null; limit?: number; offset?: number }) {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  const where = opts.status ? eq(schema.games.status, opts.status) : undefined;
  const db = getDb();
  const rows = db.select().from(schema.games).where(where).orderBy(desc(schema.games.createdAt)).limit(limit).offset(offset).all();
  const total = db.select({ n: count() }).from(schema.games).where(where).get()?.n ?? 0;
  return {
    total,
    limit,
    offset,
    games: rows.map((r) => {
      const puzzle = PuzzleSchema.parse(JSON.parse(r.puzzleSnapshot));
      const player = ProfileSnapshotSchema.parse(JSON.parse(r.playerProfileSnapshot));
      const judge = ProfileSnapshotSchema.parse(JSON.parse(r.judgeProfileSnapshot));
      return {
        id: r.id,
        status: r.status,
        puzzleId: r.puzzleId,
        puzzleName: puzzle.name ?? puzzle.id,
        playerName: player.name,
        judgeName: judge.name,
        seed: r.seed,
        summary: r.summary ? GameSummarySchema.parse(JSON.parse(r.summary)) : null,
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        createdAt: r.createdAt,
      };
    }),
  };
}

export async function cancelGame(id: string): Promise<{ gameId: string; status: string }> {
  const row = getRow(id);
  const rg = running.get(id);
  if (!rg) throw new ApiError(409, "not_running", `Game "${id}" is not running (status: ${row.status})`);
  rg.controller.abort();
  const log = await rg.done;
  return { gameId: id, status: log.status };
}

/** Delete a finished game and its events. A running game must be cancelled first. */
export function deleteGame(id: string): void {
  const row = getRow(id);
  if (running.has(id) || row.status === "running") {
    throw new ApiError(409, "conflict", `Game "${id}" is still running; cancel it before deleting`);
  }
  const db = getDb();
  db.transaction((tx) => {
    tx.delete(schema.gameEvents).where(eq(schema.gameEvents.gameId, id)).run();
    tx.delete(schema.games).where(eq(schema.games.id, id)).run();
  });
}

export function isRunning(id: string): boolean {
  return running.has(id);
}
