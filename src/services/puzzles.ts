import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { validatePuzzle } from "@/engine/puzzle";
import { PuzzleSchema } from "@/engine/schemas";
import type { Puzzle } from "@/engine/types";
import { ApiError, notFound } from "./errors";

export interface PuzzleResult {
  index: number;
  ok: boolean;
  id: string | null;
  name: string | null;
  errors: string[];
  warnings: string[];
  puzzle?: Puzzle;
}

function asList(body: unknown): unknown[] {
  return Array.isArray(body) ? body : [body];
}

export function validatePuzzles(body: unknown): { results: PuzzleResult[] } {
  return {
    results: asList(body).map((p, index) => {
      const r = validatePuzzle(p);
      return r.ok
        ? { index, ok: true, id: r.puzzle.id, name: r.puzzle.name, errors: [], warnings: r.warnings, puzzle: r.puzzle }
        : { index, ok: false, id: null, name: null, errors: r.errors, warnings: r.warnings };
    }),
  };
}

function exists(id: string): boolean {
  return !!getDb().select({ id: schema.puzzles.id }).from(schema.puzzles).where(eq(schema.puzzles.id, id)).get();
}

function insert(p: Puzzle): void {
  getDb()
    .insert(schema.puzzles)
    .values({ id: p.id, name: p.name, source: p.source, data: JSON.stringify(p), createdAt: new Date().toISOString() })
    .run();
}

/** Create one puzzle or many; each is validated and stored independently (4.1). */
export function createPuzzles(body: unknown): { results: PuzzleResult[]; created: number; failed: number } {
  const { results } = validatePuzzles(body);
  const seen = new Set<string>();
  for (const r of results) {
    if (!r.ok || !r.puzzle) continue;
    if (exists(r.puzzle.id) || seen.has(r.puzzle.id)) {
      r.ok = false;
      r.errors.push(`A puzzle with id "${r.puzzle.id}" already exists.`);
      continue;
    }
    insert(r.puzzle);
    seen.add(r.puzzle.id);
  }
  for (const r of results) delete r.puzzle;
  const created = results.filter((r) => r.ok).length;
  return { results, created, failed: results.length - created };
}

/**
 * Store an inline game puzzle (6.1). Reuses an existing puzzle with the same id and
 * identical content; a different puzzle under an existing id is a conflict.
 */
export function storeInlinePuzzle(input: unknown): Puzzle {
  const r = validatePuzzle(input);
  if (!r.ok) throw new ApiError(400, "invalid_puzzle", "Inline puzzle is invalid", { errors: r.errors, warnings: r.warnings });
  if (exists(r.puzzle.id)) {
    const stored = getPuzzle(r.puzzle.id);
    if (JSON.stringify(stored) !== JSON.stringify(r.puzzle)) {
      throw new ApiError(409, "conflict", `A different puzzle with id "${r.puzzle.id}" already exists`);
    }
    return stored;
  }
  insert(r.puzzle);
  return r.puzzle;
}

export function listPuzzles() {
  return getDb()
    .select({ id: schema.puzzles.id, name: schema.puzzles.name, source: schema.puzzles.source, created_at: schema.puzzles.createdAt })
    .from(schema.puzzles)
    .orderBy(desc(schema.puzzles.createdAt))
    .all();
}

export function getPuzzle(id: string): Puzzle {
  const r = getDb().select().from(schema.puzzles).where(eq(schema.puzzles.id, id)).get();
  if (!r) throw notFound("Puzzle", id);
  return PuzzleSchema.parse(JSON.parse(r.data));
}

/**
 * Replace an existing puzzle's content. The body may carry a new id: the puzzle is then
 * re-keyed and games that reference it are repointed (their snapshots keep the old id, so
 * history is unaffected). Omitting the id keeps the current one.
 */
export function updatePuzzle(id: string, body: unknown): { puzzle: Puzzle; warnings: string[] } {
  getPuzzle(id);
  const input = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : body;
  const given = input && typeof input === "object" && "id" in input && input.id != null ? String(input.id).trim() : "";
  const newId = given || id;
  const r = validatePuzzle(input && typeof input === "object" ? { ...input, id: newId } : input);
  if (!r.ok) throw new ApiError(400, "invalid_puzzle", r.errors.join("; "), { errors: r.errors, warnings: r.warnings });
  if (newId !== id && exists(newId)) throw new ApiError(409, "conflict", `A puzzle with id "${newId}" already exists`);
  const db = getDb();
  db.transaction((tx) => {
    if (newId === id) {
      tx.update(schema.puzzles).set({ name: r.puzzle.name, source: r.puzzle.source, data: JSON.stringify(r.puzzle) }).where(eq(schema.puzzles.id, id)).run();
      return;
    }
    const old = tx.select().from(schema.puzzles).where(eq(schema.puzzles.id, id)).get()!;
    tx.insert(schema.puzzles)
      .values({ id: newId, name: r.puzzle.name, source: r.puzzle.source, data: JSON.stringify(r.puzzle), createdAt: old.createdAt })
      .run();
    tx.update(schema.games).set({ puzzleId: newId }).where(eq(schema.games.puzzleId, id)).run();
    tx.delete(schema.puzzles).where(eq(schema.puzzles.id, id)).run();
  });
  return { puzzle: r.puzzle, warnings: r.warnings };
}

export function deletePuzzle(id: string): void {
  getPuzzle(id);
  const used = getDb().select({ id: schema.games.id }).from(schema.games).where(eq(schema.games.puzzleId, id)).get();
  if (used) throw new ApiError(409, "conflict", `Puzzle "${id}" is used by one or more games and cannot be deleted`);
  getDb().delete(schema.puzzles).where(eq(schema.puzzles.id, id)).run();
}
