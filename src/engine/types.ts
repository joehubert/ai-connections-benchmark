// Shared engine types. No Next.js or DB imports here.

export type Color = "yellow" | "green" | "blue" | "purple";
export const LEVEL_COLORS: readonly Color[] = ["yellow", "green", "blue", "purple"];

export function levelToColor(level: number | null | undefined): Color | null {
  if (level === null || level === undefined) return null;
  return LEVEL_COLORS[level] ?? null;
}

export interface PuzzleGroup {
  category: string;
  level: number | null;
  words: string[]; // display forms (trimmed)
}

export interface Puzzle {
  id: string;
  name: string | null;
  source: string | null;
  groups: PuzzleGroup[];
}

export type Provider =
  | "openai"
  | "anthropic"
  | "google"
  | "openai_compatible"
  | "typesafe"
  | "google_decision"
  | "openai_decision"
  | "decision_custom"
  | "mock";
export const PROVIDERS: readonly Provider[] = [
  "openai",
  "anthropic",
  "google",
  "openai_compatible",
  "typesafe",
  "google_decision",
  "openai_decision",
  "decision_custom",
  "mock",
];

/** Profile settings safe to store in a game record (never contains a key). */
export interface ProfileSnapshot {
  profileId: string;
  name: string;
  provider: Provider;
  model: string;
  baseUrl: string | null;
  temperature: number | null;
  maxOutputTokens: number;
  timeoutMs: number;
  extraParams: Record<string, unknown>;
}

/** A profile with its API key resolved, ready to build an adapter. Server-only. */
export interface ResolvedModelProfile extends ProfileSnapshot {
  apiKey: string | null;
}

export type ConversationMode = "history" | "stateless";

/** Engine-level config: everything already loaded and resolved. */
export interface GameConfig {
  gameId?: string;
  puzzle: Puzzle;
  playerProfile: ProfileSnapshot;
  judgeProfile: ProfileSnapshot;
  maxMistakes: number;
  maxInvalidRetries: number;
  conversationMode: ConversationMode;
  seed?: number | null;
}

export type ScoredResult = "correct" | "one_away" | "incorrect";
/** "truncated": the reply hit the output token limit. It never costs a mistake. */
export type RejectedOutcome = "invalid" | "already_guessed" | "truncated";
export type AttemptOutcome = ScoredResult | RejectedOutcome;

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface PlayerState {
  remaining_tiles: string[];
  solved_groups: { category: string; color: Color | null; words: string[] }[];
  max_mistakes: number;
  mistakes_made: number;
  mistakes_remaining: number;
  previous_guesses: { words: string[]; result: ScoredResult }[];
  last_result: AttemptOutcome | null;
  last_error: string | null;
  retries_remaining: number;
}

export interface ParsedGuess {
  words: string[]; // display forms
  connection: string;
  word_links: Record<string, string>; // keyed by display form
  confidence: number | null;
  reasoning: string | null;
}

export interface Attempt {
  attempt: number;
  startedAt: string;
  stateSent: PlayerState;
  messagesInRequest: number;
  rawResponse: string | null;
  parsed: unknown | null;
  outcome: AttemptOutcome | null; // null if the provider call failed
  error: string | null;
  warnings: string[];
  latencyMs: number | null;
  usage: Usage | null;
  raw?: unknown;
}

export type JudgeStatus = "ok" | "error";

export interface JudgeRecord {
  status: JudgeStatus;
  requestSent: unknown;
  modelVersion: string | null;
  verdict: "yes" | "no" | null;
  rationale: string | null;
  confidence: number | null;
  probabilities: Record<string, number> | null;
  rawResponse: string | null;
  attempts: number;
  latencyMs: number | null;
  usage: Usage | null;
  error: { kind: string; message: string; providerStatus: number | null } | null;
}

export interface Guess extends ParsedGuess {
  result: ScoredResult;
  matchedGroup: { category: string; level: number | null; color: Color | null } | null;
  setCorrect: boolean;
  connectionCorrect: boolean | null;
  judge: JudgeRecord | null;
}

export interface Penalty {
  reason: "retries_exhausted";
  lastOutcome: Exclude<RejectedOutcome, "truncated">; // truncation never penalises
}

export interface Turn {
  turn: number;
  attempts: Attempt[];
  guess: Guess | null;
  penalty: Penalty | null;
  mistakesAfterTurn: number | null; // null while the turn is in progress
}

export type GameStatus = "pending" | "running" | "won" | "lost" | "error" | "cancelled" | "interrupted";
export const FINISHED_STATUSES: readonly GameStatus[] = ["won", "lost", "error", "cancelled", "interrupted"];

export interface GameErrorInfo {
  kind: string;
  message: string;
  providerStatus: number | null;
}

/** One request/reply in the post-game debrief. */
export interface DebriefAttempt {
  attempt: number;
  messageSent: string;
  messagesInRequest: number;
  rawResponse: string | null;
  error: string | null;
  latencyMs: number | null;
  usage: Usage | null;
}

export type DebriefStatus = "ok" | "invalid" | "error" | "cancelled";

/**
 * After a won or lost game the player is asked how it solved the puzzle and
 * whether it searched the web. Self-reported; never affects the score.
 */
export interface DebriefRecord {
  status: DebriefStatus;
  howSolved: string | null;
  usedWebSearch: boolean | null;
  warnings: string[];
  attempts: DebriefAttempt[];
}

/** The player's self-reported method, copied from a successful debrief. */
export interface HowSolved {
  description: string;
  usedWebSearch: boolean;
}

export interface GameSummary {
  groupsSolved: number;
  mistakesMade: number;
  scoredGuesses: number;
  correctSets: number;
  oneAwayGuesses: number;
  incorrectGuesses: number;
  connectionsJudged: number;
  connectionsCorrect: number;
  judgeErrors: number;
  rejectedReplies: number;
  invalidReplies: number;
  alreadyGuessedReplies: number;
  /** Replies cut off at the output token limit (no mistake charged). */
  truncatedReplies: number;
  penalties: number;
  playerAttempts: number;
  playerTokens: { input: number; output: number };
  judgeTokens: { input: number; output: number };
  /** Player's own account of how it solved the puzzle; null if no valid debrief. */
  howSolved: HowSolved | null;
}

export interface PromptsInfo {
  playerGuideSha256: string;
  judgePromptFile: string;
  judgePromptSha256: string;
}

export interface GameLog {
  schemaVersion: 1;
  gameId: string;
  status: GameStatus;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  config: {
    maxMistakes: number;
    maxInvalidRetries: number;
    conversationMode: ConversationMode;
    seed: number;
  };
  prompts: PromptsInfo;
  playerModel: ProfileSnapshot;
  judgeModel: ProfileSnapshot;
  puzzle: Puzzle;
  initialBoard: string[];
  turns: Turn[];
  conversation: ChatMessage[];
  result: { solvedGroupsInOrder: string[]; unsolvedGroups: string[] };
  debrief: DebriefRecord | null;
  summary: GameSummary;
  error: GameErrorInfo | null;
}

// ---- Events (emitted via onEvent and persisted to game_events) ----

export interface GameStartedPayload {
  gameId: string;
  startedAt: string;
  config: GameLog["config"];
  prompts: PromptsInfo;
  playerModel: ProfileSnapshot;
  judgeModel: ProfileSnapshot;
  puzzle: Puzzle;
  initialBoard: string[];
}

export type GameEvent =
  | { type: "game_started"; payload: GameStartedPayload }
  | {
      type: "attempt_started";
      payload: { turn: number; attempt: number; startedAt: string; stateSent: PlayerState; messagesInRequest: number };
    }
  | {
      type: "attempt_completed";
      payload: {
        turn: number;
        attempt: number;
        rawResponse: string;
        parsed: unknown | null;
        outcome: AttemptOutcome;
        error: string | null;
        warnings: string[];
        latencyMs: number;
        usage: Usage | null;
        raw: unknown;
      };
    }
  | {
      type: "attempt_failed";
      payload: { turn: number; attempt: number; error: GameErrorInfo };
    }
  | {
      type: "guess_scored";
      payload: { turn: number; guess: Omit<Guess, "connectionCorrect" | "judge">; mistakesMade: number };
    }
  | { type: "penalty"; payload: { turn: number; penalty: Penalty; mistakesMade: number } }
  | { type: "judge_completed"; payload: { turn: number; connectionCorrect: boolean | null; judge: JudgeRecord } }
  | { type: "debrief_completed"; payload: { debrief: DebriefRecord } }
  | { type: "game_finished"; payload: { status: "won" | "lost"; endedAt: string } }
  | { type: "game_error"; payload: { endedAt: string; error: GameErrorInfo } }
  | { type: "game_cancelled"; payload: { endedAt: string } };

export type GameEventType = GameEvent["type"];
