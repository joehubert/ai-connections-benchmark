import type { ProfileSnapshot, Puzzle } from "@/engine/types";

export const EXAMPLE_PUZZLE = {
  id: "example-001",
  name: "Example puzzle",
  source: "Hand-written test puzzle",
  groups: [
    { category: "Types of fish", level: 0, words: ["BASS", "SOLE", "PIKE", "PERCH"] },
    { category: "Things with keys", level: 1, words: ["PIANO", "MAP", "LOCK", "KEYBOARD"] },
    { category: "___BALL", level: 2, words: ["FOOT", "BASKET", "SNOW", "EYE"] },
    { category: "___FLY", level: 3, words: ["FIRE", "BUTTER", "DRAGON", "HORSE"] },
  ],
};

export const PUZZLE: Puzzle = EXAMPLE_PUZZLE as Puzzle;

export function snapshot(overrides: Partial<ProfileSnapshot> = {}): ProfileSnapshot {
  return {
    profileId: "p-" + (overrides.name ?? "mock"),
    name: "mock",
    provider: "mock",
    model: "mock",
    baseUrl: null,
    temperature: null,
    maxOutputTokens: 2000,
    timeoutMs: 120000,
    extraParams: {},
    ...overrides,
  };
}

export interface GuessOpts {
  connection?: string;
  confidence?: number | null;
  reasoning?: string | null;
  links?: Record<string, string>;
}

/** A well-formed player reply. */
export function reply(words: string[], opts: GuessOpts = {}): string {
  const obj: Record<string, unknown> = {
    action: "guess",
    words,
    connection: opts.connection ?? "some connection",
    word_links: opts.links ?? Object.fromEntries(words.map((w) => [w, `link for ${w}`])),
  };
  if (opts.confidence !== null) obj.confidence = opts.confidence ?? 0.8;
  if (opts.reasoning !== null) obj.reasoning = opts.reasoning ?? "because";
  return JSON.stringify(obj);
}

export const G = {
  fish: ["BASS", "SOLE", "PIKE", "PERCH"],
  keys: ["PIANO", "MAP", "LOCK", "KEYBOARD"],
  ball: ["FOOT", "BASKET", "SNOW", "EYE"],
  fly: ["FIRE", "BUTTER", "DRAGON", "HORSE"],
};
