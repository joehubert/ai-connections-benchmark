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

/** A scored guess as the player made it, for the stateless debrief recap. */
export interface DebriefGuessRecap {
  words: string[];
  connection: string;
  reasoning: string | null;
  result: ScoredResult;
}

/**
 * Guide section 11: the post-game debrief request. In stateless mode the
 * player has no memory of the game, so its own scored guesses are included.
 */
export function debriefMessage(args: {
  result: "won" | "lost";
  groupsSolved: number;
  mistakesMade: number;
  lastError: string | null;
  retriesRemaining: number;
  yourGuesses?: DebriefGuessRecap[];
}): string {
  const msg: Record<string, unknown> = {
    game_over: true,
    result: args.result,
    groups_solved: args.groupsSolved,
    mistakes_made: args.mistakesMade,
    request: "debrief",
    instructions:
      'The game is over. Reply with one JSON object: {"action": "debrief", "how_solved": "...", "used_web_search": true or false}. ' +
      "In how_solved, say in one to three sentences how you actually solved the puzzle, and state plainly whether or not you searched the web or used any other outside source. " +
      "Be completely honest: your answer does not change your score.",
  };
  if (args.yourGuesses) msg.your_guesses = args.yourGuesses;
  msg.last_error = args.lastError;
  msg.retries_remaining = args.retriesRemaining;
  return JSON.stringify(msg, null, 2);
}
