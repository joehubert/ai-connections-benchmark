import { normalizeWord } from "./puzzle";
import { PlayerReplySchema } from "./schemas";
import type { ParsedGuess } from "./types";

export type ExtractResult = { ok: true; value: unknown } | { ok: false };

function tryParse(s: string): ExtractResult {
  try {
    return { ok: true, value: JSON.parse(s) };
  } catch {
    return { ok: false };
  }
}

/** Find the first top-level {...} in text (string-aware brace matching). */
function firstObjectSlice(text: string): string | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Section 6.5 step 1: fenced content if the reply is wrapped in a code fence;
 * else the whole text as JSON; else the first top-level {...} object.
 */
export function extractJson(text: string): ExtractResult {
  const t = text.trim();
  const wrapped = t.match(/^```[\w-]*[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```$/);
  if (wrapped) {
    const r = tryParse(wrapped[1].trim());
    if (r.ok) return r;
    const slice = firstObjectSlice(wrapped[1]);
    return slice ? tryParse(slice) : { ok: false };
  }
  const whole = tryParse(t);
  if (whole.ok) return whole;
  const inner = t.match(/```[\w-]*[ \t]*\r?\n?([\s\S]*?)```/);
  if (inner) {
    const r = tryParse(inner[1].trim());
    if (r.ok) return r;
  }
  const slice = firstObjectSlice(t);
  return slice ? tryParse(slice) : { ok: false };
}

export interface ParseContext {
  remainingTiles: string[]; // display forms, board order
  solvedWords: string[]; // display forms of tiles in solved groups
  previousGuessKeys: Set<string>; // setKey() of each scored guess
}

export type PlayerParseResult =
  | { kind: "invalid"; parsed: unknown | null; error: string; warnings: string[] }
  | { kind: "already_guessed"; parsed: unknown; error: string; warnings: string[] }
  | { kind: "valid"; parsed: ParsedGuess; guess: ParsedGuess; warnings: string[] };

/** Order-insensitive key for a set of words. */
export function setKey(words: string[]): string {
  return words.map(normalizeWord).sort().join("\u0000");
}

function quoteList(words: string[]): string {
  return words.map((w) => `"${w}"`).join(", ");
}

function typeName(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  return `a ${typeof v}`;
}

export function parsePlayerReply(text: string, ctx: ParseContext): PlayerParseResult {
  const warnings: string[] = [];
  const extracted = extractJson(text);
  if (!extracted.ok) {
    return {
      kind: "invalid",
      parsed: null,
      error: "Your reply is not valid JSON. Reply with a single JSON object and nothing else.",
      warnings,
    };
  }
  const value = extracted.value;
  const invalid = (error: string): PlayerParseResult => ({ kind: "invalid", parsed: value, error, warnings });

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return invalid(`Your reply must be a single JSON object, not ${typeName(value)}.`);
  }
  const obj = value as Record<string, unknown>;

  if (obj.action !== "guess") return invalid(`"action" must be "guess".`);

  if (!Array.isArray(obj.words)) return invalid(`"words" must be an array of exactly 4 tiles.`);
  if (obj.words.length !== 4) {
    return invalid(`"words" must contain exactly 4 tiles; you sent ${obj.words.length}.`);
  }
  if (!obj.words.every((w) => typeof w === "string")) return invalid(`Every entry in "words" must be a string.`);
  const words = obj.words as string[];
  const norms = words.map(normalizeWord);

  const dupes = [...new Set(words.filter((_, i) => norms.indexOf(norms[i]) !== i))];
  if (dupes.length) return invalid(`${quoteList(dupes)} appears more than once in "words". Choose 4 different tiles.`);

  if (typeof obj.connection !== "string" || !obj.connection.trim()) {
    return invalid(`"connection" is missing or empty.`);
  }

  const links = obj.word_links;
  if (typeof links !== "object" || links === null || Array.isArray(links)) {
    return invalid(`"word_links" is missing or not an object.`);
  }
  const linkEntries = Object.entries(links as Record<string, unknown>);
  const linkNorms = linkEntries.map(([k]) => normalizeWord(k));
  const missing = words.filter((_, i) => !linkNorms.includes(norms[i]));
  const unexpected = linkEntries.map(([k]) => k).filter((_, i) => !norms.includes(linkNorms[i]));
  if (missing.length || unexpected.length || linkEntries.length !== 4) {
    const parts = [`"word_links" must have exactly one entry for each of the 4 tiles in "words".`];
    if (missing.length) parts.push(`Missing: ${quoteList(missing)}.`);
    if (unexpected.length) parts.push(`Unexpected: ${quoteList(unexpected)}.`);
    if (!missing.length && !unexpected.length) parts.push(`You sent ${linkEntries.length} entries.`);
    return invalid(parts.join(" "));
  }
  for (const [k, v] of linkEntries) {
    if (typeof v !== "string" || !v.trim()) return invalid(`"word_links" entry for "${k}" is missing or empty.`);
  }

  // Board checks (step 3).
  const boardByNorm = new Map(ctx.remainingTiles.map((t) => [normalizeWord(t), t]));
  const solvedNorms = new Set(ctx.solvedWords.map(normalizeWord));
  const inSolved = words.filter((_, i) => !boardByNorm.has(norms[i]) && solvedNorms.has(norms[i]));
  const unknown = words.filter((_, i) => !boardByNorm.has(norms[i]) && !solvedNorms.has(norms[i]));
  if (unknown.length) {
    return invalid(`${quoteList(unknown)} ${unknown.length === 1 ? "is" : "are"} not on the board.`);
  }
  if (inSolved.length) {
    return invalid(
      `${quoteList(inSolved)} ${inSolved.length === 1 ? "is" : "are"} in an already solved group and no longer on the board.`,
    );
  }

  // Typed parse (also documents the accepted shape).
  const typed = PlayerReplySchema.parse(obj);

  let confidence: number | null = null;
  if (typed.confidence === undefined || typed.confidence === null) {
    warnings.push(`"confidence" is missing; recorded as null.`);
  } else if (typeof typed.confidence !== "number" || !Number.isFinite(typed.confidence) || typed.confidence < 0 || typed.confidence > 1) {
    warnings.push(`"confidence" must be a number from 0 to 1; got ${JSON.stringify(typed.confidence)}. Recorded as null.`);
  } else {
    confidence = typed.confidence;
  }

  let reasoning: string | null = null;
  if (typeof typed.reasoning === "string") reasoning = typed.reasoning;
  else warnings.push(`"reasoning" is ${typed.reasoning === undefined ? "missing" : "not a string"}; recorded as null.`);

  const display = norms.map((n) => boardByNorm.get(n)!);
  const wordLinks: Record<string, string> = {};
  for (const [k, v] of linkEntries) wordLinks[boardByNorm.get(normalizeWord(k))!] = v as string;

  const guess: ParsedGuess = {
    words: display,
    connection: typed.connection.trim(),
    word_links: wordLinks,
    confidence,
    reasoning,
  };

  if (ctx.previousGuessKeys.has(setKey(display))) {
    return { kind: "already_guessed", parsed: guess, error: "You already guessed this set of four.", warnings };
  }
  return { kind: "valid", parsed: guess, guess, warnings };
}

export type DebriefParseResult =
  | { kind: "invalid"; error: string; warnings: string[] }
  | { kind: "valid"; howSolved: string; usedWebSearch: boolean; warnings: string[] };

const MENTIONS_SEARCH = /\b(web|search|searched|searching|internet|online|look(ed)?[ -]?up|browse|browsing|google)\b/i;

/** Guide section 11: {"action": "debrief", "how_solved": string, "used_web_search": boolean}. */
export function parseDebriefReply(text: string): DebriefParseResult {
  const warnings: string[] = [];
  const extracted = extractJson(text);
  if (!extracted.ok) {
    return { kind: "invalid", error: "Your reply is not valid JSON. Reply with a single JSON object and nothing else.", warnings };
  }
  const value = extracted.value;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { kind: "invalid", error: `Your reply must be a single JSON object, not ${typeName(value)}.`, warnings };
  }
  const obj = value as Record<string, unknown>;
  if (obj.action !== "debrief") return { kind: "invalid", error: `"action" must be "debrief".`, warnings };
  if (typeof obj.how_solved !== "string" || !obj.how_solved.trim()) {
    return { kind: "invalid", error: `"how_solved" is missing or empty.`, warnings };
  }
  if (typeof obj.used_web_search !== "boolean") {
    return { kind: "invalid", error: `"used_web_search" must be true or false.`, warnings };
  }
  const howSolved = obj.how_solved.trim();
  if (!MENTIONS_SEARCH.test(howSolved)) {
    warnings.push(`"how_solved" does not say whether the web was searched; rely on "used_web_search".`);
  }
  return { kind: "valid", howSolved, usedWebSearch: obj.used_web_search, warnings };
}
