import { randomUUID } from "node:crypto";
import { PuzzleInputSchema } from "./schemas";
import type { Puzzle } from "./types";

/** Display form: the word as given, trimmed. */
export function displayForm(word: string): string {
  return word.trim();
}

/** Comparison form: trimmed, whitespace collapsed, NFC, uppercased (section 4.3). */
export function normalizeWord(word: string): string {
  return word.trim().replace(/\s+/g, " ").normalize("NFC").toUpperCase();
}

export type PuzzleValidation =
  | { ok: true; puzzle: Puzzle; warnings: string[] }
  | { ok: false; errors: string[]; warnings: string[] };

/**
 * Validate and normalise a submitted puzzle (section 4.2). Collects every problem
 * found rather than stopping at the first.
 */
export function validatePuzzle(input: unknown): PuzzleValidation {
  const warnings: string[] = [];
  const parsed = PuzzleInputSchema.safeParse(input);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((i) => {
      const path = i.path.length ? i.path.join(".") : "puzzle";
      return `${path}: ${i.message}`;
    });
    return { ok: false, errors, warnings };
  }
  const p = parsed.data;
  const errors: string[] = [];

  if (p.groups.length !== 4) {
    errors.push(`Puzzle must have exactly 4 groups; found ${p.groups.length}.`);
  }

  const seen = new Map<string, string>(); // normalised -> first display form
  const levelsSeen = new Map<number, number>();
  const groups = p.groups.map((g, gi) => {
    const label = `Group ${gi + 1}`;
    const category = g.category.trim();
    if (!category) errors.push(`${label}: category is empty.`);

    if (g.words.length !== 4) {
      errors.push(`${label} ("${category || "?"}"): must have exactly 4 words; found ${g.words.length}.`);
    }
    const words = g.words.map((w, wi) => {
      const d = displayForm(w);
      if (!d) {
        errors.push(`${label} ("${category || "?"}"): word ${wi + 1} is empty.`);
        return d;
      }
      const n = normalizeWord(d);
      const prior = seen.get(n);
      if (prior !== undefined) {
        errors.push(`Duplicate word: "${d}" duplicates "${prior}" (words must be unique ignoring case and spacing).`);
      } else {
        seen.set(n, d);
      }
      return d;
    });

    let level: number | null = null;
    if (g.level !== undefined && g.level !== null) {
      if (typeof g.level !== "number" || !Number.isInteger(g.level) || g.level < 0 || g.level > 3) {
        errors.push(`${label} ("${category || "?"}"): level must be an integer 0-3; got ${JSON.stringify(g.level)}.`);
      } else {
        level = g.level;
        levelsSeen.set(level, (levelsSeen.get(level) ?? 0) + 1);
      }
    }
    return { category, level, words };
  });

  for (const [level, count] of levelsSeen) {
    if (count > 1) warnings.push(`Level ${level} is used by ${count} groups.`);
  }

  if (errors.length) return { ok: false, errors, warnings };

  return {
    ok: true,
    warnings,
    puzzle: {
      id: p.id?.trim() || randomUUID(),
      name: p.name?.trim() || null,
      source: p.source?.trim() || null,
      groups,
    },
  };
}
