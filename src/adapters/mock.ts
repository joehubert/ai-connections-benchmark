// Mock chat adapter (section 8.3). No network.
import { z } from "zod";
import { ProviderError } from "@/engine/ports";
import type { ChatAdapter, ChatRequest, ChatResponse } from "@/engine/ports";
import { normalizeWord } from "@/engine/puzzle";
import { PuzzleSchema } from "@/engine/schemas";
import type { ResolvedModelProfile } from "@/engine/types";

const ScriptedErrorSchema = z.object({
  error: z.object({
    kind: z.enum(["timeout", "rate_limit", "server", "auth", "bad_request", "network", "unknown"]),
    message: z.string().optional(),
    status: z.number().optional(),
  }),
});

// A reply cut off at the output token limit (simulates finish_reason "length").
const ScriptedTruncatedSchema = z.object({ truncated: z.literal(true), text: z.string().default("") });

const delay = { delayMs: z.number().int().min(0).max(60000).optional() }; // simulated latency

export const MockScriptSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("scripted"),
    // Each entry is a reply string, {"error": {...}} to simulate a provider error,
    // or {"truncated": true, "text": "..."} to simulate hitting the output token limit.
    responses: z.array(z.union([z.string(), ScriptedErrorSchema, ScriptedTruncatedSchema])),
    ...delay,
  }),
  z.object({
    mode: z.literal("solver"),
    // Optional: when omitted, the game service supplies the game's puzzle.
    puzzle: PuzzleSchema.partial({ id: true, name: true, source: true }).optional(),
    ...delay,
  }),
  z.object({ mode: z.literal("judge"), verdict: z.enum(["yes", "no"]).default("yes"), rationale: z.string().optional(), ...delay }),
]);
export type MockScript = z.infer<typeof MockScriptSchema>;

/** The script lives at extraParams.script (or extraParams itself if it has a "mode"). */
export function getMockScript(extraParams: Record<string, unknown>): MockScript | null {
  const candidate = extraParams.script ?? (typeof extraParams.mode === "string" ? extraParams : undefined);
  if (candidate === undefined) return null;
  const r = MockScriptSchema.safeParse(candidate);
  if (!r.success) throw new ProviderError("bad_request", `Invalid mock script: ${r.error.issues.map((i) => i.message).join("; ")}`);
  return r.data;
}

function ok(text: string, req: ChatRequest, started: number): ChatResponse {
  return {
    text,
    latencyMs: Math.max(1, Math.round(performance.now() - started)),
    usage: { inputTokens: Math.ceil((req.system.length + req.messages.reduce((n, m) => n + m.content.length, 0)) / 4), outputTokens: Math.ceil(text.length / 4) },
    raw: { mock: true, text },
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(t);
      reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
    };
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}

function lastUserState(req: ChatRequest): { remaining_tiles?: unknown; game_over?: unknown } | null {
  const last = [...req.messages].reverse().find((m) => m.role === "user");
  if (!last) return null;
  try {
    const v = JSON.parse(last.content);
    return typeof v === "object" && v !== null ? v : null;
  } catch {
    return null;
  }
}

export class MockAdapter implements ChatAdapter {
  private index = 0;
  readonly calls: ChatRequest[] = [];
  constructor(private readonly script: MockScript | null) {}

  async complete(req: ChatRequest): Promise<ChatResponse> {
    if (req.signal?.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
    this.calls.push({ system: req.system, messages: req.messages.map((m) => ({ ...m })) });
    const started = performance.now();
    const s = this.script;
    if (s?.delayMs) await sleep(s.delayMs, req.signal);
    const state = lastUserState(req);

    // Post-game debrief (guide section 11): the solver reads answers from its script.
    if (s?.mode === "solver" && state?.game_over === true) {
      return ok(
        JSON.stringify({
          action: "debrief",
          how_solved: "Mock solver: I read the answer groups from my configured puzzle script and submitted each one; I did not search the web.",
          used_web_search: false,
        }),
        req,
        started,
      );
    }

    // Connection tests (and any non-game prompt) get a plain OK.
    if (!s || (s.mode === "solver" && !Array.isArray(state?.remaining_tiles))) return ok("OK", req, started);

    if (s.mode === "scripted") {
      const next = s.responses[this.index++];
      if (next === undefined) {
        throw new ProviderError("bad_request", `Mock script exhausted after ${s.responses.length} responses`);
      }
      if (typeof next === "string") return ok(next, req, started);
      if ("truncated" in next) return { ...ok(next.text, req, started), truncated: true };
      throw new ProviderError(next.error.kind, next.error.message ?? `Mock ${next.error.kind} error`, { status: next.error.status });
    }

    if (s.mode === "judge") {
      return ok(JSON.stringify({ verdict: s.verdict, rationale: s.rationale ?? `Mock judge always answers ${s.verdict}.` }), req, started);
    }

    // solver
    if (!s.puzzle) throw new ProviderError("bad_request", "Mock solver has no puzzle");
    const remaining = new Set((state!.remaining_tiles as unknown[]).map((t) => normalizeWord(String(t))));
    const tiles = new Map((state!.remaining_tiles as unknown[]).map((t) => [normalizeWord(String(t)), String(t)]));
    const group = s.puzzle.groups.find((g) => g.words.every((w) => remaining.has(normalizeWord(w))));
    if (!group) return ok(`{"action": "guess", "words": [], "connection": "none"}`, req, started);
    const words = group.words.map((w) => tiles.get(normalizeWord(w))!);
    return ok(
      JSON.stringify({
        action: "guess",
        words,
        connection: group.category,
        word_links: Object.fromEntries(words.map((w) => [w, `fits "${group.category}"`])),
        confidence: 1,
        reasoning: "Mock solver: this group is fully on the board.",
      }),
      req,
      started,
    );
  }
}

export function createMockAdapter(profile: Pick<ResolvedModelProfile, "extraParams">): MockAdapter {
  return new MockAdapter(getMockScript(profile.extraParams));
}
