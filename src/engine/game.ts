import { randomUUID } from "node:crypto";
import { evaluateGuess } from "./evaluate";
import { assembleLog } from "./log";
import { parseDebriefReply, parsePlayerReply, setKey } from "./parse";
import { isAbortError, JudgeParseError, ProviderError } from "./ports";
import type { ChatAdapter, ChatResponse, JudgeAdapter, JudgeResult } from "./ports";
import { buildPlayerState, debriefMessage, sha256, stateMessage } from "./prompts";
import type { DebriefGuessRecap } from "./prompts";
import { normalizeWord } from "./puzzle";
import { isJudgeOnly } from "./providers";
import { randomSeed, seededShuffle } from "./shuffle";
import { levelToColor } from "./types";
import type {
  AttemptOutcome,
  ChatMessage,
  DebriefAttempt,
  DebriefRecord,
  GameConfig,
  GameErrorInfo,
  GameEvent,
  GameLog,
  Guess,
  JudgeRecord,
  PuzzleGroup,
  ScoredResult,
} from "./types";

export interface RunGameDeps {
  player: ChatAdapter;
  judge: JudgeAdapter;
  playerGuide: string;
  onEvent?: (event: GameEvent) => void | Promise<void>;
  signal?: AbortSignal;
  now?: () => Date;
  /** Backoff delays between provider retries (section 6.8). Default [2000, 4000, 8000]. */
  retryDelaysMs?: number[];
}

export const DEFAULT_RETRY_DELAYS_MS = [2000, 4000, 8000];
const MAX_JUDGE_PARSE_RETRIES = 2;
const MAX_RETRY_AFTER_MS = 60_000;
/**
 * Replies cut off at the output token limit cost no mistake and use no retries,
 * because running out of tokens is a setup problem, not bad play. After this many
 * in one turn the game ends with an error instead of looping.
 */
export const MAX_TRUNCATED_PER_TURN = 3;

export const TRUNCATED_ERROR =
  "Your reply was cut off because it reached the output token limit, so no guess was received. " +
  "This did not cost a mistake. Think more briefly and reply with the JSON guess sooner.";

/** History text for a reply; never empty, since some providers reject empty assistant turns. */
function historyText(resp: ChatResponse): string {
  if (resp.text.trim()) return resp.text;
  return resp.truncated ? "(no reply: cut off at the output token limit)" : "(empty reply)";
}

class CancelledError extends Error {
  constructor() {
    super("Game cancelled");
    this.name = "AbortError";
  }
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return signal?.aborted ? Promise.reject(new CancelledError()) : Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new CancelledError());
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CancelledError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Call fn, retrying retryable ProviderErrors with backoff (section 6.8). */
async function withProviderRetries<T>(fn: () => Promise<T>, delays: number[], signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw new CancelledError();
    try {
      return await fn();
    } catch (e) {
      if (isAbortError(e, signal)) throw new CancelledError();
      if (!(e instanceof ProviderError) || !e.retryable || attempt >= delays.length) throw e;
      const wait = e.retryAfterMs != null ? Math.min(e.retryAfterMs, MAX_RETRY_AFTER_MS) : delays[attempt];
      await abortableSleep(wait, signal);
    }
  }
}

function toErrorInfo(e: unknown): GameErrorInfo {
  if (e instanceof ProviderError) return { kind: e.kind, message: e.message, providerStatus: e.status };
  if (e instanceof Error) {
    const kind = (e as Error & { errorKind?: string }).errorKind ?? "internal";
    return { kind, message: e.message, providerStatus: null };
  }
  return { kind: "internal", message: String(e), providerStatus: null };
}

export function validateGameConfig(config: GameConfig): void {
  if (!Number.isInteger(config.maxMistakes) || config.maxMistakes < 1) throw new Error("maxMistakes must be an integer >= 1");
  if (!Number.isInteger(config.maxInvalidRetries) || config.maxInvalidRetries < 0) {
    throw new Error("maxInvalidRetries must be an integer >= 0");
  }
  if (config.conversationMode !== "history" && config.conversationMode !== "stateless") {
    throw new Error('conversationMode must be "history" or "stateless"');
  }
  if (isJudgeOnly(config.playerProfile.provider)) {
    throw new Error(`A ${config.playerProfile.provider} (decision model) profile can only be used as the judge`);
  }
  if (config.puzzle.groups.length !== 4 || config.puzzle.groups.some((g) => g.words.length !== 4)) {
    throw new Error("Puzzle must have 4 groups of 4 words");
  }
  if (config.seed != null && (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 0xffffffff)) {
    throw new Error("seed must be a 32-bit unsigned integer");
  }
}

/** Judge one correct guess with parse retries (6.7) and provider retries (6.8). Never throws except on cancel. */
async function runJudge(
  judge: JudgeAdapter,
  officialCategory: string,
  proposedConnection: string,
  delays: number[],
  signal?: AbortSignal,
): Promise<JudgeRecord> {
  let calls = 0;
  let lastParse: JudgeParseError | null = null;
  for (let i = 0; i <= MAX_JUDGE_PARSE_RETRIES; i++) {
    try {
      const r: JudgeResult = await withProviderRetries(
        () => {
          calls++;
          return judge.judge({ officialCategory, proposedConnection, signal });
        },
        delays,
        signal,
      );
      return {
        status: "ok",
        requestSent: r.requestSent,
        modelVersion: r.modelVersion ?? null,
        verdict: r.verdict,
        rationale: r.rationale,
        confidence: r.confidence,
        probabilities: r.probabilities,
        rawResponse: r.rawResponse,
        attempts: calls,
        latencyMs: r.latencyMs,
        usage: r.usage ?? null,
        error: null,
      };
    } catch (e) {
      if (e instanceof CancelledError || isAbortError(e, signal)) throw new CancelledError();
      if (e instanceof JudgeParseError) {
        lastParse = e;
        continue;
      }
      const info = toErrorInfo(e);
      return {
        status: "error",
        requestSent: lastParse?.requestSent ?? null,
        modelVersion: null,
        verdict: null,
        rationale: null,
        confidence: null,
        probabilities: null,
        rawResponse: lastParse?.rawResponse ?? null,
        attempts: calls,
        latencyMs: null,
        usage: null,
        error: info,
      };
    }
  }
  return {
    status: "error",
    requestSent: lastParse?.requestSent ?? null,
    modelVersion: null,
    verdict: null,
    rationale: null,
    confidence: null,
    probabilities: null,
    rawResponse: lastParse?.rawResponse ?? null,
    attempts: calls,
    latencyMs: lastParse?.latencyMs ?? null,
    usage: lastParse?.usage ?? null,
    error: { kind: "parse_error", message: lastParse?.message ?? "Judge reply could not be parsed", providerStatus: null },
  };
}

/**
 * Guide section 11: ask the player how it solved the puzzle and whether it
 * searched the web. Never throws and never changes the game result.
 */
async function runDebrief(args: {
  config: GameConfig;
  deps: RunGameDeps;
  conversation: ChatMessage[];
  result: "won" | "lost";
  groupsSolved: number;
  mistakesMade: number;
  myGuesses: DebriefGuessRecap[];
  delays: number[];
}): Promise<DebriefRecord> {
  const { config, deps, conversation, delays } = args;
  const signal = deps.signal;
  const attempts: DebriefAttempt[] = [];
  const record = (status: DebriefRecord["status"], extra: Partial<DebriefRecord> = {}): DebriefRecord => ({
    status,
    howSolved: null,
    usedWebSearch: null,
    warnings: [],
    attempts,
    ...extra,
  });
  let lastError: string | null = null;
  for (let retries = config.maxInvalidRetries; ; retries--) {
    if (signal?.aborted) return record("cancelled");
    const content = debriefMessage({
      result: args.result,
      groupsSolved: args.groupsSolved,
      mistakesMade: args.mistakesMade,
      lastError,
      retriesRemaining: retries,
      yourGuesses: config.conversationMode === "stateless" ? args.myGuesses : undefined,
    });
    const userMsg: ChatMessage = { role: "user", content };
    let messages: ChatMessage[];
    if (config.conversationMode === "history") {
      conversation.push(userMsg);
      messages = conversation.map((m) => ({ ...m }));
    } else {
      messages = [userMsg];
    }
    const attempt: DebriefAttempt = {
      attempt: attempts.length + 1,
      messageSent: content,
      messagesInRequest: messages.length,
      rawResponse: null,
      error: null,
      latencyMs: null,
      usage: null,
    };
    attempts.push(attempt);
    let resp: ChatResponse;
    try {
      resp = await withProviderRetries(() => deps.player.complete({ system: deps.playerGuide, messages, signal }), delays, signal);
    } catch (e) {
      if (e instanceof CancelledError || isAbortError(e, signal)) return record("cancelled");
      const info = toErrorInfo(e);
      attempt.error = `Provider error (${info.kind}): ${info.message}`;
      return record("error");
    }
    if (config.conversationMode === "history") conversation.push({ role: "assistant", content: historyText(resp) });
    Object.assign(attempt, { rawResponse: resp.text, latencyMs: resp.latencyMs, usage: resp.usage ?? null });
    const parsed = parseDebriefReply(resp.text);
    if (parsed.kind === "valid") {
      return record("ok", { howSolved: parsed.howSolved, usedWebSearch: parsed.usedWebSearch, warnings: parsed.warnings });
    }
    const error = resp.truncated ? TRUNCATED_ERROR : parsed.error;
    attempt.error = error;
    if (retries === 0) return record("invalid");
    lastError = error;
  }
}

/** Run one game to completion (section 6). Always resolves with a log unless the config is invalid. */
export async function runGame(config: GameConfig, deps: RunGameDeps): Promise<GameLog> {
  validateGameConfig(config);
  const now = deps.now ?? (() => new Date());
  const delays = deps.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const signal = deps.signal;
  const events: GameEvent[] = [];
  const emit = async (e: GameEvent) => {
    events.push(e);
    await deps.onEvent?.(e);
  };

  const puzzle = config.puzzle;
  const seed = config.seed ?? randomSeed();
  const initialBoard = seededShuffle(
    puzzle.groups.flatMap((g) => g.words),
    seed,
  );

  await emit({
    type: "game_started",
    payload: {
      gameId: config.gameId ?? randomUUID(),
      startedAt: now().toISOString(),
      config: {
        maxMistakes: config.maxMistakes,
        maxInvalidRetries: config.maxInvalidRetries,
        conversationMode: config.conversationMode,
        seed,
      },
      prompts: {
        playerGuideSha256: sha256(deps.playerGuide),
        judgePromptFile: deps.judge.promptFile,
        judgePromptSha256: deps.judge.promptSha256,
      },
      playerModel: config.playerProfile,
      judgeModel: config.judgeProfile,
      puzzle,
      initialBoard,
    },
  });

  let remaining = initialBoard.slice();
  const solved: PuzzleGroup[] = [];
  const previous: { words: string[]; result: ScoredResult }[] = [];
  const previousKeys = new Set<string>();
  const conversation: ChatMessage[] = [];
  const myGuesses: DebriefGuessRecap[] = [];
  let mistakes = 0;
  let lastResult: AttemptOutcome | null = null;
  let lastError: string | null = null;
  let turnNo = 0;

  try {
    while (solved.length < puzzle.groups.length && mistakes < config.maxMistakes) {
      turnNo++;
      let retries = config.maxInvalidRetries;
      let truncatedThisTurn = 0;
      for (let attemptNo = 1; ; attemptNo++) {
        if (signal?.aborted) throw new CancelledError();
        const state = buildPlayerState({
          remainingTiles: remaining,
          solvedGroups: solved,
          maxMistakes: config.maxMistakes,
          mistakesMade: mistakes,
          previousGuesses: previous,
          lastResult,
          lastError,
          retriesRemaining: retries,
        });
        const userMsg: ChatMessage = { role: "user", content: stateMessage(state) };
        let messages: ChatMessage[];
        if (config.conversationMode === "history") {
          conversation.push(userMsg);
          messages = conversation.map((m) => ({ ...m }));
        } else {
          messages = [userMsg];
        }
        await emit({
          type: "attempt_started",
          payload: { turn: turnNo, attempt: attemptNo, startedAt: now().toISOString(), stateSent: state, messagesInRequest: messages.length },
        });

        let resp: ChatResponse;
        try {
          resp = await withProviderRetries(
            () => deps.player.complete({ system: deps.playerGuide, messages, signal }),
            delays,
            signal,
          );
        } catch (e) {
          if (!(e instanceof CancelledError)) {
            await emit({ type: "attempt_failed", payload: { turn: turnNo, attempt: attemptNo, error: toErrorInfo(e) } });
          }
          throw e;
        }
        if (config.conversationMode === "history") conversation.push({ role: "assistant", content: historyText(resp) });

        const parsed = parsePlayerReply(resp.text, {
          remainingTiles: remaining,
          solvedWords: solved.flatMap((g) => g.words),
          previousGuessKeys: previousKeys,
        });
        const base = {
          turn: turnNo,
          attempt: attemptNo,
          rawResponse: resp.text,
          parsed: parsed.parsed,
          warnings: parsed.warnings,
          latencyMs: resp.latencyMs,
          usage: resp.usage ?? null,
          raw: resp.raw,
        };

        // A cut-off reply that still parses (e.g. JSON complete, trailing text lost) is accepted.
        if (parsed.kind === "invalid" && resp.truncated) {
          truncatedThisTurn++;
          await emit({ type: "attempt_completed", payload: { ...base, outcome: "truncated", error: TRUNCATED_ERROR } });
          lastResult = "truncated";
          lastError = TRUNCATED_ERROR;
          if (truncatedThisTurn >= MAX_TRUNCATED_PER_TURN) {
            throw Object.assign(
              new Error(
                `The player's reply hit the output token limit (${config.playerProfile.maxOutputTokens} tokens) ` +
                  `${truncatedThisTurn} times in turn ${turnNo}. Raise "Max output tokens" on the player's model profile and rerun.`,
              ),
              { errorKind: "output_truncated" },
            );
          }
          continue;
        }

        if (parsed.kind !== "valid") {
          await emit({ type: "attempt_completed", payload: { ...base, outcome: parsed.kind, error: parsed.error } });
          lastResult = parsed.kind;
          if (retries === 0) {
            mistakes++;
            lastError = `${parsed.error} This counted as a mistake.`;
            await emit({
              type: "penalty",
              payload: { turn: turnNo, penalty: { reason: "retries_exhausted", lastOutcome: parsed.kind }, mistakesMade: mistakes },
            });
            break;
          }
          retries--;
          lastError = parsed.error;
          continue;
        }

        const g = parsed.guess;
        const unsolved = puzzle.groups.filter((pg) => !solved.includes(pg));
        const ev = evaluateGuess(g.words, unsolved);
        await emit({ type: "attempt_completed", payload: { ...base, outcome: ev.result, error: null } });

        if (ev.group) {
          solved.push(ev.group);
          const solvedNorms = new Set(ev.group.words.map(normalizeWord));
          remaining = remaining.filter((t) => !solvedNorms.has(normalizeWord(t)));
        } else {
          mistakes++;
        }
        previous.push({ words: g.words, result: ev.result });
        myGuesses.push({ words: g.words, connection: g.connection, reasoning: g.reasoning, result: ev.result });
        previousKeys.add(setKey(g.words));

        const guess: Omit<Guess, "connectionCorrect" | "judge"> = {
          ...g,
          result: ev.result,
          matchedGroup: ev.group
            ? { category: ev.group.category, level: ev.group.level, color: levelToColor(ev.group.level) }
            : null,
          setCorrect: ev.result === "correct",
        };
        await emit({ type: "guess_scored", payload: { turn: turnNo, guess, mistakesMade: mistakes } });

        if (ev.group) {
          const judged = await runJudge(deps.judge, ev.group.category, g.connection, delays, signal);
          await emit({
            type: "judge_completed",
            payload: {
              turn: turnNo,
              connectionCorrect: judged.status === "ok" ? judged.verdict === "yes" : null,
              judge: judged,
            },
          });
        }

        lastResult = ev.result;
        lastError = null;
        break;
      }
    }
    const finalStatus = solved.length === puzzle.groups.length ? "won" : "lost";
    const debrief = await runDebrief({
      config,
      deps,
      conversation,
      result: finalStatus,
      groupsSolved: solved.length,
      mistakesMade: mistakes,
      myGuesses,
      delays,
    });
    await emit({ type: "debrief_completed", payload: { debrief } });
    await emit({ type: "game_finished", payload: { status: finalStatus, endedAt: now().toISOString() } });
  } catch (e) {
    if (e instanceof CancelledError || isAbortError(e, signal)) {
      await emit({ type: "game_cancelled", payload: { endedAt: now().toISOString() } });
    } else {
      await emit({ type: "game_error", payload: { endedAt: now().toISOString(), error: toErrorInfo(e) } });
    }
  }

  return assembleLog(events);
}
