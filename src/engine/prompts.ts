import { createHash } from "node:crypto";
import { levelToColor } from "./types";
import type { AttemptOutcome, PlayerState, PuzzleGroup, ScoredResult } from "./types";

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function buildPlayerState(args: {
  remainingTiles: string[];
  solvedGroups: PuzzleGroup[];
  maxMistakes: number;
  mistakesMade: number;
  previousGuesses: { words: string[]; result: ScoredResult }[];
  lastResult: AttemptOutcome | null;
  lastError: string | null;
  retriesRemaining: number;
}): PlayerState {
  return {
    remaining_tiles: [...args.remainingTiles],
    solved_groups: args.solvedGroups.map((g) => ({
      category: g.category,
      color: levelToColor(g.level),
      words: [...g.words],
    })),
    max_mistakes: args.maxMistakes,
    mistakes_made: args.mistakesMade,
    mistakes_remaining: args.maxMistakes - args.mistakesMade,
    previous_guesses: args.previousGuesses.map((g) => ({ words: [...g.words], result: g.result })),
    last_result: args.lastResult,
    last_error: args.lastError,
    retries_remaining: args.retriesRemaining,
  };
}

/** Section 7.1: each user message is the pretty-printed state. */
export function stateMessage(state: PlayerState): string {
  return JSON.stringify(state, null, 2);
}

/** Section 7.2: the single user message sent to a chat-model judge. */
export function chatJudgeUserMessage(officialCategory: string, proposedConnection: string): string {
  return JSON.stringify({ official_category: officialCategory, proposed_connection: proposedConnection });
}

/** Section 7.3: the plain-text evidence/state sent to a decision model (one field per line). */
export function decisionEvidence(officialCategory: string, proposedConnection: string): string {
  return `Official category: ${officialCategory}\nProposed connection: ${proposedConnection}`;
}
