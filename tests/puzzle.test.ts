import { describe, expect, it } from "vitest";
import { normalizeWord, validatePuzzle } from "@/engine/puzzle";
import { seededShuffle } from "@/engine/shuffle";
import { EXAMPLE_PUZZLE } from "./helpers";

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x));
}

describe("puzzle validation (14.15)", () => {
  it("accepts the example puzzle", () => {
    const r = validatePuzzle(EXAMPLE_PUZZLE);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.puzzle.groups).toHaveLength(4);
      expect(r.warnings).toEqual([]);
    }
  });

  it("generates an id when omitted and trims words", () => {
    const p = clone(EXAMPLE_PUZZLE) as Record<string, unknown>;
    delete p.id;
    (p.groups as { words: string[] }[])[0].words[0] = "  BASS  ";
    const r = validatePuzzle(p);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.puzzle.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(r.puzzle.groups[0].words[0]).toBe("BASS");
    }
  });

  it("rejects wrong number of groups", () => {
    const p = clone(EXAMPLE_PUZZLE);
    p.groups.pop();
    const r = validatePuzzle(p);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/exactly 4 groups; found 3/);
  });

  it("rejects a group without exactly 4 words", () => {
    const p = clone(EXAMPLE_PUZZLE);
    p.groups[1].words.push("DOOR");
    const r = validatePuzzle(p);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/Group 2.*exactly 4 words; found 5/);
  });

  it("rejects empty words and categories", () => {
    const p = clone(EXAMPLE_PUZZLE);
    p.groups[0].words[2] = "   ";
    p.groups[3].category = " ";
    const r = validatePuzzle(p);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.join(" ")).toMatch(/word 3 is empty/);
      expect(r.errors.join(" ")).toMatch(/Group 4: category is empty/);
    }
  });

  it("rejects duplicates differing only by case or spacing", () => {
    const p = clone(EXAMPLE_PUZZLE);
    p.groups[1].words[0] = "bass";
    const r = validatePuzzle(p);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/Duplicate word: "bass" duplicates "BASS"/);

    const q = clone(EXAMPLE_PUZZLE);
    q.groups[0].words[0] = "ICE CREAM";
    q.groups[1].words[0] = " ice   cream ";
    const r2 = validatePuzzle(q);
    expect(r2.ok).toBe(false);
  });

  it("rejects non-integer or out-of-range levels", () => {
    for (const bad of [4, -1, 1.5, "2"]) {
      const p = clone(EXAMPLE_PUZZLE) as unknown as { groups: { level: unknown }[] };
      p.groups[0].level = bad;
      const r = validatePuzzle(p);
      expect(r.ok, `level ${JSON.stringify(bad)}`).toBe(false);
      if (!r.ok) expect(r.errors.join(" ")).toMatch(/level must be an integer 0-3/);
    }
  });

  it("allows missing levels (color null) and warns on duplicate levels", () => {
    const p = clone(EXAMPLE_PUZZLE) as unknown as { groups: { level?: number }[] };
    delete p.groups[0].level;
    p.groups[2].level = 3;
    const r = validatePuzzle(p);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.puzzle.groups[0].level).toBeNull();
      expect(r.warnings.join(" ")).toMatch(/Level 3 is used by 2 groups/);
    }
  });

  it("rejects non-object input with a message", () => {
    const r = validatePuzzle("nope");
    expect(r.ok).toBe(false);
  });

  it("normalises words for comparison", () => {
    expect(normalizeWord("  ice   cream ")).toBe("ICE CREAM");
    expect(normalizeWord("café")).toBe(normalizeWord("CAFÉ"));
  });
});

describe("seeded shuffle (14.14)", () => {
  const words = EXAMPLE_PUZZLE.groups.flatMap((g) => g.words);
  it("is deterministic for a seed", () => {
    expect(seededShuffle(words, 123456789)).toEqual(seededShuffle(words, 123456789));
  });
  it("differs across seeds", () => {
    const boards = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => seededShuffle(words, s).join(",")));
    expect(boards.size).toBeGreaterThanOrEqual(7);
  });
  it("is a permutation", () => {
    expect(seededShuffle(words, 42).slice().sort()).toEqual(words.slice().sort());
  });
});
