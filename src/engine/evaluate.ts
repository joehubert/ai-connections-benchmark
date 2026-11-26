import { normalizeWord } from "./puzzle";
import type { PuzzleGroup, ScoredResult } from "./types";

export interface Evaluation {
  result: ScoredResult;
  group: PuzzleGroup | null; // the matched group when correct
}

/** Section 6.6. `words` must already be validated against the board. */
export function evaluateGuess(words: string[], unsolvedGroups: PuzzleGroup[]): Evaluation {
  const guess = new Set(words.map(normalizeWord));
  let best = 0;
  for (const g of unsolvedGroups) {
    const hits = g.words.filter((w) => guess.has(normalizeWord(w))).length;
    if (hits === 4) return { result: "correct", group: g };
    best = Math.max(best, hits);
  }
  return { result: best === 3 ? "one_away" : "incorrect", group: null };
}
