import { describe, expect, it } from "vitest";
import { createAdapter, createJudgeAdapter } from "@/adapters";
import { MockAdapter } from "@/adapters/mock";
import { redact } from "@/adapters/http";
import { getPath, renderTemplate } from "@/adapters/decision/template";
import { runGame } from "@/engine/game";
import { JudgeParseError, ProviderError } from "@/engine/ports";
import { GameLogSchema } from "@/engine/schemas";
import type { ResolvedModelProfile } from "@/engine/types";
import { readFileSync } from "node:fs";
import { G, PUZZLE, reply, snapshot } from "./helpers";

interface Captured {
  url: string;
  method: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function fakeFetch(responder: (req: Captured, n: number) => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const req: Captured = {
      url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: init?.body ? JSON.parse(String(init.body)) : {},
    };
    calls.push(req);
    if (init?.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return responder(req, calls.length);
  }) as typeof fetch;
  return { impl, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function profile(over: Partial<ResolvedModelProfile>): ResolvedModelProfile {
  return { ...snapshot({ provider: "openai", model: "gpt-x" }), apiKey: "sk-test-key-123456789", ...over };
}

const REQ = { system: "SYS", messages: [{ role: "user" as const, content: "hi" }, { role: "assistant" as const, content: "yo" }, { role: "user" as const, content: "again" }] };

describe("OpenAI adapter", () => {
  it("sends a Chat Completions request and reads the text", async () => {
    const f = fakeFetch(() =>
      json({ choices: [{ message: { content: "hello", reasoning_content: "HIDDEN" } }], usage: { prompt_tokens: 10, completion_tokens: 3 } }),
    );
    const a = createAdapter(profile({ extraParams: { reasoning_effort: "low" } }), { fetchImpl: f.impl });
    const r = await a.complete(REQ);
    expect(r.text).toBe("hello");
    expect(r.usage).toEqual({ inputTokens: 10, outputTokens: 3 });
    expect((r.raw as { choices: unknown[] }).choices).toBeDefined();
    const c = f.calls[0];
    expect(c.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(c.headers.get("authorization")).toBe("Bearer sk-test-key-123456789");
    expect(c.body).toEqual({
      model: "gpt-x",
      messages: [{ role: "system", content: "SYS" }, ...REQ.messages],
      max_completion_tokens: 2000,
      reasoning_effort: "low",
    });
  });

  it("sends temperature only when set", async () => {
    const f = fakeFetch(() => json({ choices: [{ message: { content: "x" } }] }));
    await createAdapter(profile({ temperature: 0 }), { fetchImpl: f.impl }).complete(REQ);
    expect(f.calls[0].body.temperature).toBe(0);
  });

  it("openai_compatible uses baseUrl, max_tokens, and works without a key", async () => {
    const f = fakeFetch(() => json({ choices: [{ message: { content: "local" } }] }));
    const a = createAdapter(profile({ provider: "openai_compatible", baseUrl: "http://localhost:11434/v1/", apiKey: null }), { fetchImpl: f.impl });
    expect((await a.complete(REQ)).text).toBe("local");
    expect(f.calls[0].url).toBe("http://localhost:11434/v1/chat/completions");
    expect(f.calls[0].headers.get("authorization")).toBeNull();
    expect(f.calls[0].body.max_tokens).toBe(2000);
  });
});

describe("truncation detection", () => {
  it("OpenAI: finish_reason length", async () => {
    const f = fakeFetch((_, n) => json({ choices: [{ finish_reason: n === 1 ? "length" : "stop", message: { content: null } }] }));
    const a = createAdapter(profile({}), { fetchImpl: f.impl });
    expect((await a.complete(REQ)).truncated).toBe(true);
    expect((await a.complete(REQ)).truncated).toBe(false);
  });

  it("Google: finishReason MAX_TOKENS", async () => {
    const f = fakeFetch((_, n) => json({ candidates: [{ finishReason: n === 1 ? "MAX_TOKENS" : "STOP", content: { parts: [{ text: "{" }] } }] }));
    const a = createAdapter(profile({ provider: "google", model: "gemini-x", apiKey: "AIzaFAKEFAKEFAKEFAKE" }), { fetchImpl: f.impl });
    expect((await a.complete(REQ)).truncated).toBe(true);
    expect((await a.complete(REQ)).truncated).toBe(false);
  });

  it("Anthropic: stop_reason max_tokens", async () => {
    const f = fakeFetch((_, n) =>
      json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-x",
        content: [{ type: "text", text: "{" }],
        stop_reason: n === 1 ? "max_tokens" : "end_turn",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );
    const a = createAdapter(profile({ provider: "anthropic", model: "claude-x", apiKey: "sk-ant-abcdefghijklmnop" }), { fetchImpl: f.impl });
    expect((await a.complete(REQ)).truncated).toBe(true);
    expect((await a.complete(REQ)).truncated).toBe(false);
  });
});

describe("Anthropic adapter", () => {
  it("puts system top-level and returns text blocks only", async () => {
    const f = fakeFetch(() =>
      json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        content: [
          { type: "thinking", thinking: "HIDDEN", signature: "s" },
          { type: "text", text: "answer" },
        ],
        stop_reason: "end_turn",
        usage: { input_tokens: 12, output_tokens: 4 },
      }),
    );
    const a = createAdapter(profile({ provider: "anthropic", model: "claude-opus-5-5", apiKey: "sk-ant-abcdefghijklmnop" }), { fetchImpl: f.impl });
    const r = await a.complete(REQ);
    expect(r.text).toBe("answer");
    expect(r.usage).toEqual({ inputTokens: 12, outputTokens: 4 });
    const c = f.calls[0];
    expect(c.url).toBe("https://api.anthropic.com/v1/messages");
    expect(c.headers.get("x-api-key") ?? c.headers.get("authorization")?.replace("Bearer ", "")).toBe("sk-ant-abcdefghijklmnop");
    expect(c.body).toMatchObject({ model: "claude-opus-5-5", system: "SYS", messages: REQ.messages, max_tokens: 2000 });
    expect(c.body.temperature).toBeUndefined();
  });

  it("maps errors to ProviderError kinds", async () => {
    for (const [status, kind] of [[401, "auth"], [400, "bad_request"], [404, "bad_request"], [429, "rate_limit"], [529, "server"]] as const) {
      const f = fakeFetch(() => json({ type: "error", error: { type: "x", message: "nope" } }, status, { "retry-after": "3", "x-should-retry": "false" }));
      const a = createAdapter(profile({ provider: "anthropic", apiKey: "sk-ant-abcdefghijklmnop" }), { fetchImpl: f.impl });
      const err = await a.complete(REQ).catch((e) => e);
      expect(err, String(status)).toBeInstanceOf(ProviderError);
      expect(err.kind).toBe(kind);
      expect(err.status).toBe(status);
      if (status === 429) expect(err.retryAfterMs).toBe(3000);
    }
  });
});

describe("Google adapter", () => {
  it("uses systemInstruction and maps roles; excludes thought parts", async () => {
    const f = fakeFetch(() =>
      json({
        candidates: [{ content: { parts: [{ text: "HIDDEN", thought: true }, { text: "gem" }] } }],
        usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2, thoughtsTokenCount: 5 },
      }),
    );
    const a = createAdapter(profile({ provider: "google", model: "gemini-3-pro", apiKey: "AIzaFAKEFAKEFAKEFAKE", temperature: 0.5 }), { fetchImpl: f.impl });
    const r = await a.complete(REQ);
    expect(r.text).toBe("gem");
    expect(r.usage).toEqual({ inputTokens: 7, outputTokens: 7 });
    const c = f.calls[0];
    expect(c.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro:generateContent");
    expect(c.headers.get("x-goog-api-key")).toBe("AIzaFAKEFAKEFAKEFAKE");
    expect(c.body).toEqual({
      systemInstruction: { parts: [{ text: "SYS" }] },
      contents: [
        { role: "user", parts: [{ text: "hi" }] },
        { role: "model", parts: [{ text: "yo" }] },
        { role: "user", parts: [{ text: "again" }] },
      ],
      generationConfig: { maxOutputTokens: 2000, temperature: 0.5 },
    });
  });

  it("deep-merges extraParams into nested config", async () => {
    const f = fakeFetch(() => json({ candidates: [] }));
    const a = createAdapter(
      profile({ provider: "google", extraParams: { generationConfig: { thinkingConfig: { thinkingBudget: 0 } } } }),
      { fetchImpl: f.impl },
    );
    expect((await a.complete(REQ)).text).toBe("");
    expect(f.calls[0].body.generationConfig).toEqual({ maxOutputTokens: 2000, thinkingConfig: { thinkingBudget: 0 } });
  });
});

describe("HTTP error mapping (fetch adapters)", () => {
  const cases: [number, string][] = [
    [400, "bad_request"],
    [401, "auth"],
    [403, "auth"],
    [404, "bad_request"],
    [408, "timeout"],
    [429, "rate_limit"],
    [500, "server"],
    [503, "server"],
  ];
  for (const [status, kind] of cases) {
    it(`${status} -> ${kind}`, async () => {
      const f = fakeFetch(() => json({ error: { message: "Incorrect API key provided: sk-test-key-123456789" } }, status, { "retry-after": "2" }));
      const err = await createAdapter(profile({}), { fetchImpl: f.impl }).complete(REQ).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.kind).toBe(kind);
      expect(err.status).toBe(status);
      expect(err.retryAfterMs).toBe(2000);
      expect(err.message).not.toContain("sk-test-key-123456789");
    });
  }

  it("network failure -> network", async () => {
    const f = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const err = await createAdapter(profile({}), { fetchImpl: f.impl }).complete(REQ).catch((e) => e);
    expect(err.kind).toBe("network");
  });

  it("timeout -> timeout", async () => {
    const slow = (async (_u: unknown, init?: RequestInit) =>
      new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))) as typeof fetch;
    const err = await createAdapter(profile({ timeoutMs: 20 }), { fetchImpl: slow }).complete(REQ).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe("timeout");
  });

  it("caller abort is an AbortError, not a ProviderError", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const f = fakeFetch(() => json({}));
    const err = await createAdapter(profile({}), { fetchImpl: f.impl }).complete({ ...REQ, signal: ctl.signal }).catch((e) => e);
    expect(err.name).toBe("AbortError");
  });

  it("missing key -> auth error without a request", async () => {
    const f = fakeFetch(() => json({}));
    const err = await createAdapter(profile({ apiKey: null }), { fetchImpl: f.impl }).complete(REQ).catch((e) => e);
    expect(err.kind).toBe("auth");
    expect(f.calls).toHaveLength(0);
  });

  it("redacts keys", () => {
    expect(redact("bad key sk-abcdefghijklmnopqrstu here", null)).toBe("bad key *** here");
    expect(redact("my-secret-value", "my-secret-value")).toBe("***");
  });
});

describe("12. decision models cannot be players", () => {
  for (const provider of ["typesafe", "google_decision", "openai_decision", "decision_custom"] as const) {
    it(`createAdapter rejects ${provider}`, () => {
      expect(() => createAdapter(profile({ provider }))).toThrow(/judge-only/);
    });
  }
});

const JEV_TEXT = readFileSync("prompts/judge_decision.json", "utf8");
const JEV_Q = JSON.parse(JEV_TEXT);
const jevProfile = (over: Partial<ResolvedModelProfile> = {}) =>
  profile({ provider: "typesafe", model: "jev-latest", baseUrl: "https://api.typesafe.ai", apiKey: "ts-key-abcdefghijklmnop", ...over });
const JEV_OK = {
  model: "jev-1.13.0",
  answers: { verdict: { type: "choice", choice: "yes", confidence: 0.97, probabilities: { yes: 0.97, no: 0.03 } } },
  usage: { input_tokens: 180, output_tokens: 5 },
};
const GEMINI_OK = {
  answers: { verdict: { type: "choice", choice: "yes", confidence: 0.9, probabilities: { yes: 0.9, no: 0.1 } } },
  usage: { total_input_tokens: 200, total_output_tokens: 0 },
};
const OPENAI_OK = {
  answers: [
    { type: "choice", name: "verdict", choice: "yes", confidence: 0.8, probabilities: [{ value: "yes", probability: 0.8 }, { value: "no", probability: 0.2 }] },
  ],
  usage: { input_tokens: 150 },
};
const STATE = "Official category: ___FLY\nProposed connection: Words before fly";

describe("decision-model presets: request and response mapping", () => {
  it("Gemini Decision: x-goog-api-key, `input`, questions map", async () => {
    const f = fakeFetch(() => json(GEMINI_OK));
    const judge = createJudgeAdapter(
      profile({ provider: "google_decision", model: "gemini-decision-1", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "gm-key-abcdefghijklmnop" }),
      { fetchImpl: f.impl },
    );
    const r = await judge.judge({ officialCategory: "___FLY", proposedConnection: "Words before fly" });
    const c = f.calls[0];
    expect(c.url).toBe("https://generativelanguage.googleapis.com/v1beta/decisions");
    expect(c.headers.get("x-goog-api-key")).toBe("gm-key-abcdefghijklmnop");
    expect(c.headers.get("authorization")).toBeNull();
    expect(c.body).toEqual({
      model: "gemini-decision-1",
      input: STATE,
      questions: { verdict: { type: "choice", instructions: JEV_Q.instructions, criteria: JEV_Q.criteria } },
    });
    expect(r).toMatchObject({ verdict: "yes", confidence: 0.9, probabilities: { yes: 0.9, no: 0.1 }, modelVersion: null, usage: { inputTokens: 200, outputTokens: 0 } });
  });

  it("OpenAI Decisions: Bearer, questions array with name/choices, answers array", async () => {
    const f = fakeFetch(() => json(OPENAI_OK));
    const judge = createJudgeAdapter(
      profile({ provider: "openai_decision", model: "gpt-6-luna", baseUrl: "https://api.openai.com/v1", apiKey: "sk-testkey-abcdefghijklmnop" }),
      { fetchImpl: f.impl },
    );
    const r = await judge.judge({ officialCategory: "___FLY", proposedConnection: "Words before fly" });
    const c = f.calls[0];
    expect(c.url).toBe("https://api.openai.com/v1/decisions");
    expect(c.headers.get("authorization")).toBe("Bearer sk-testkey-abcdefghijklmnop");
    expect(c.body).toEqual({
      model: "gpt-6-luna",
      input: STATE,
      questions: [
        {
          type: "choice",
          name: "verdict",
          instructions: JEV_Q.instructions,
          choices: Object.entries(JEV_Q.criteria).map(([value, description]) => ({ value, description })),
        },
      ],
    });
    expect(r).toMatchObject({ verdict: "yes", confidence: 0.8, probabilities: { yes: 0.8, no: 0.2 }, usage: { inputTokens: 150 } });
  });

  it("OpenAI refusal answer throws JudgeParseError", async () => {
    const f = fakeFetch(() => json({ answers: [{ type: "refusal", name: "verdict" }] }));
    const err = await createJudgeAdapter(profile({ provider: "openai_decision", model: "gpt-6-luna", baseUrl: "https://api.openai.com/v1", apiKey: "sk-testkey-abcdefghijklmnop" }), { fetchImpl: f.impl })
      .judge({ officialCategory: "a", proposedConnection: "b" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(JudgeParseError);
    expect(err.message).toMatch(/refused/);
  });

  it("Gemini safety block (HTTP 400) maps to ProviderError bad_request", async () => {
    const f = fakeFetch(() => json({ error: { code: "safety", message: "blocked" } }, 400));
    const err = await createJudgeAdapter(profile({ provider: "google_decision", model: "gemini-decision-1", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "gm-key-abcdefghijklmnop" }), { fetchImpl: f.impl })
      .judge({ officialCategory: "a", proposedConnection: "b" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe("bad_request");
  });

  it("decision_custom uses extraParams.decisionSpec and keeps it out of the body", async () => {
    const f = fakeFetch(() => json({ result: { verdict: "No", p: { yes: 0.2, no: 0.8 } } }));
    const judge = createJudgeAdapter(
      profile({
        provider: "decision_custom",
        model: "m1",
        baseUrl: "https://dec.example/",
        apiKey: "cu-key-abcdefghijklmnop",
        extraParams: {
          tag: "eval",
          decisionSpec: {
            url: "{baseUrl}/judge/{model}",
            auth: { header: "X-Token" },
            body: { facts: "$evidence", ask: { id: "$questionId", text: "$instructions", options: "$choices" } },
            response: { choice: "result.verdict", probabilities: "result.p" },
          },
        },
      }),
      { fetchImpl: f.impl },
    );
    const r = await judge.judge({ officialCategory: "a", proposedConnection: "b" });
    const c = f.calls[0];
    expect(c.url).toBe("https://dec.example/judge/m1");
    expect(c.headers.get("x-token")).toBe("cu-key-abcdefghijklmnop");
    expect(c.body.tag).toBe("eval");
    expect(c.body).not.toHaveProperty("decisionSpec");
    expect((c.body.ask as { id: string }).id).toBe("verdict");
    expect(r).toMatchObject({ verdict: "no", probabilities: { yes: 0.2, no: 0.8 }, confidence: null });
  });
});

describe("decision template helpers", () => {
  it("renderTemplate substitutes typed values, keys and interpolations", () => {
    expect(renderTemplate({ $q: { a: "$list", b: "x-{m}" } }, { q: "id", list: [1, 2], m: "M" })).toEqual({ id: { a: [1, 2], b: "x-M" } });
  });
  it("getPath supports dots and array selectors", () => {
    const doc = { answers: [{ name: "a", v: 1 }, { name: "b", v: { z: 2 } }] };
    expect(getPath(doc, "answers[name=b].v.z")).toBe(2);
    expect(getPath(doc, "answers[name={q}].v", { q: "a" })).toBe(1);
    expect(getPath(doc, "answers[name=zzz].v")).toBeUndefined();
  });
});

describe("11. Jev (TypeSafe) judge adapter", () => {
  it("posts to /v1/systemone with Bearer auth and the 8.5 body; maps the answer", async () => {
    const f = fakeFetch(() => json(JEV_OK));
    const judge = createJudgeAdapter(jevProfile(), { fetchImpl: f.impl });
    expect(judge.promptFile).toBe("judge_decision.json");
    const r = await judge.judge({ officialCategory: "___FLY", proposedConnection: "Words before fly" });
    const c = f.calls[0];
    expect(c.url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(c.method).toBe("POST");
    expect(c.headers.get("authorization")).toBe("Bearer ts-key-abcdefghijklmnop");
    expect(c.headers.get("content-type")).toBe("application/json");
    const expected = {
      model: "jev-latest",
      state: STATE,
      questions: { verdict: { type: "choice", instructions: JEV_Q.instructions, criteria: JEV_Q.criteria } },
    };
    expect(c.body).toEqual(expected);
    expect(r.requestSent).toEqual(expected);
    expect(r).toMatchObject({
      verdict: "yes",
      rationale: null,
      confidence: 0.97,
      probabilities: { yes: 0.97, no: 0.03 },
      modelVersion: "jev-1.13.0",
      usage: { inputTokens: 180, outputTokens: 5 },
    });
    expect(r.rawResponse).toBe(JSON.stringify(JEV_OK));
  });

  it("merges extraParams and honours baseUrl", async () => {
    const f = fakeFetch(() => json(JEV_OK));
    await createJudgeAdapter(jevProfile({ baseUrl: "https://jev.example/", extraParams: { tag: "eval" } }), { fetchImpl: f.impl }).judge({
      officialCategory: "a",
      proposedConnection: "b",
    });
    expect(f.calls[0].url).toBe("https://jev.example/v1/systemone");
    expect(f.calls[0].body.tag).toBe("eval");
  });

  it("an unexpected choice throws JudgeParseError", async () => {
    const f = fakeFetch(() => json({ ...JEV_OK, answers: { verdict: { type: "choice", choice: "maybe" } } }));
    const err = await createJudgeAdapter(jevProfile(), { fetchImpl: f.impl }).judge({ officialCategory: "a", proposedConnection: "b" }).catch((e) => e);
    expect(err).toBeInstanceOf(JudgeParseError);
    expect(err.rawResponse).toContain("maybe");
  });

  it("a missing answers.verdict throws JudgeParseError", async () => {
    const f = fakeFetch(() => json({ model: "jev-1", answers: {} }));
    const err = await createJudgeAdapter(jevProfile(), { fetchImpl: f.impl }).judge({ officialCategory: "a", proposedConnection: "b" }).catch((e) => e);
    expect(err).toBeInstanceOf(JudgeParseError);
  });

  it("HTTP errors map to ProviderError", async () => {
    const f = fakeFetch(() => json({ error: "unauthorized" }, 401));
    const err = await createJudgeAdapter(jevProfile(), { fetchImpl: f.impl }).judge({ officialCategory: "a", proposedConnection: "b" }).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe("auth");
  });

  it("9. in a game, Jev receives only the official category and the player's connection", async () => {
    const f = fakeFetch(() => json(JEV_OK));
    const judge = createJudgeAdapter(jevProfile(), { fetchImpl: f.impl });
    const player = new MockAdapter({
      mode: "scripted",
      responses: [
        reply(G.fly, { connection: "Words before fly", reasoning: "SECRET-REASONING", links: { FIRE: "SECRET-LINK", BUTTER: "b", DRAGON: "d", HORSE: "h" } }),
        reply(G.fish, { connection: "Fish" }),
        reply(G.keys, { connection: "Keys" }),
        reply(G.ball, { connection: "Balls" }),
      ],
    });
    const log = await runGame(
      { puzzle: PUZZLE, playerProfile: snapshot(), judgeProfile: snapshot({ provider: "typesafe", model: "jev-latest" }), maxMistakes: 10, maxInvalidRetries: 2, conversationMode: "history", seed: 1 },
      { player, judge, playerGuide: "GUIDE", retryDelaysMs: [0, 0, 0] },
    );
    expect(log.status).toBe("won");
    expect(f.calls).toHaveLength(4);
    expect(f.calls[0].body.state).toBe("Official category: ___FLY\nProposed connection: Words before fly");
    expect(Object.keys(f.calls[0].body).sort()).toEqual(["model", "questions", "state"]);
    const all = JSON.stringify(f.calls.map((c) => c.body));
    for (const leak of ["SECRET", "FIRE", "BUTTER", "remaining_tiles"]) expect(all).not.toContain(leak);
    expect(log.prompts.judgePromptFile).toBe("judge_decision.json");
    expect(log.turns[0].guess?.judge).toMatchObject({ status: "ok", modelVersion: "jev-1.13.0", confidence: 0.97, rationale: null, attempts: 1 });
    expect(log.summary.judgeTokens).toEqual({ input: 720, output: 20 });
    expect(GameLogSchema.safeParse(log).success).toBe(true);
  });

  it("connection test sends a one-question request", async () => {
    const f = fakeFetch(() => json({ model: "jev-1", answers: { greeting: { type: "choice", choice: "yes" } } }));
    const judge = createJudgeAdapter(jevProfile(), { fetchImpl: f.impl }) as import("@/adapters/decision/judge").DecisionJudge;
    await judge.testConnection();
    expect(f.calls[0].body.state).toBe("Hello there");
    expect(Object.keys(f.calls[0].body.questions as object)).toEqual(["greeting"]);
  });
});
