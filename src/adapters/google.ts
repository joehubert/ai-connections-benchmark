// Google Gemini adapter (8.2), using the generateContent REST endpoint via fetch.
import { ProviderError } from "@/engine/ports";
import type { ChatAdapter, ChatRequest, ChatResponse } from "@/engine/ports";
import type { ResolvedModelProfile } from "@/engine/types";
import { mergeParams, postJson, requireKey, trimSlash } from "./http";
import type { AdapterOptions } from "./http";

const GOOGLE_BASE = "https://generativelanguage.googleapis.com/v1beta";

interface GenerateContentResponse {
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

export class GoogleChatAdapter implements ChatAdapter {
  constructor(
    private readonly profile: ResolvedModelProfile,
    private readonly opts: AdapterOptions = {},
  ) {}

  buildBody(req: ChatRequest): Record<string, unknown> {
    const p = this.profile;
    const generationConfig: Record<string, unknown> = { maxOutputTokens: p.maxOutputTokens };
    if (p.temperature !== null && p.temperature !== undefined) generationConfig.temperature = p.temperature;
    return mergeParams(
      {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig,
      },
      p.extraParams,
    );
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    const p = this.profile;
    const key = requireKey(p.apiKey, "Google");
    const model = p.model.startsWith("models/") ? p.model.slice(7) : p.model;
    const url = `${trimSlash(p.baseUrl ?? GOOGLE_BASE)}/models/${encodeURIComponent(model)}:generateContent`;
    const res = await postJson(url, this.buildBody(req), {
      headers: { "x-goog-api-key": key },
      timeoutMs: p.timeoutMs,
      signal: req.signal,
      fetchImpl: this.opts.fetchImpl,
      apiKey: key,
    });
    const data = res.json as GenerateContentResponse | null;
    if (!data || typeof data !== "object") throw new ProviderError("unknown", `Unexpected response: ${res.text.slice(0, 200)}`);
    // Thought-summary parts stay in raw only.
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const text = parts
      .filter((pt) => !pt.thought && typeof pt.text === "string")
      .map((pt) => pt.text)
      .join("");
    const u = data.usageMetadata;
    return {
      text,
      usage: {
        inputTokens: u?.promptTokenCount,
        outputTokens: u ? (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) : undefined,
      },
      latencyMs: res.latencyMs,
      raw: data,
      truncated: data.candidates?.[0]?.finishReason === "MAX_TOKENS",
    };
  }
}
