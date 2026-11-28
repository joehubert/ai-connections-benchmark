// OpenAI Chat Completions adapter, also used for openai_compatible endpoints (8.2).
import { ProviderError } from "@/engine/ports";
import type { ChatAdapter, ChatRequest, ChatResponse } from "@/engine/ports";
import type { ResolvedModelProfile } from "@/engine/types";
import { mergeParams, postJson, requireKey, trimSlash } from "./http";
import type { AdapterOptions } from "./http";

const OPENAI_BASE = "https://api.openai.com/v1";

interface ChatCompletion {
  choices?: { finish_reason?: string | null; message?: { content?: string | { type?: string; text?: string }[] | null; refusal?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class OpenAIChatAdapter implements ChatAdapter {
  private readonly compatible: boolean;
  constructor(
    private readonly profile: ResolvedModelProfile,
    private readonly opts: AdapterOptions = {},
  ) {
    this.compatible = profile.provider === "openai_compatible";
    if (this.compatible && !profile.baseUrl) throw new ProviderError("bad_request", "openai_compatible profiles require baseUrl");
  }

  buildBody(req: ChatRequest): Record<string, unknown> {
    const p = this.profile;
    const body: Record<string, unknown> = {
      model: p.model,
      messages: [{ role: "system", content: req.system }, ...req.messages.map((m) => ({ role: m.role, content: m.content }))],
    };
    // OpenAI's current models take max_completion_tokens; compatible servers mostly expect max_tokens.
    body[this.compatible ? "max_tokens" : "max_completion_tokens"] = p.maxOutputTokens;
    if (p.temperature !== null && p.temperature !== undefined) body.temperature = p.temperature;
    return mergeParams(body, p.extraParams);
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    const p = this.profile;
    const headers: Record<string, string> = {};
    if (this.compatible) {
      if (p.apiKey) headers.Authorization = `Bearer ${p.apiKey}`;
    } else {
      headers.Authorization = `Bearer ${requireKey(p.apiKey, "OpenAI")}`;
    }
    const url = `${trimSlash(p.baseUrl ?? OPENAI_BASE)}/chat/completions`;
    const res = await postJson(url, this.buildBody(req), {
      headers,
      timeoutMs: p.timeoutMs,
      signal: req.signal,
      fetchImpl: this.opts.fetchImpl,
      apiKey: p.apiKey,
    });
    const data = res.json as ChatCompletion | null;
    if (!data || !Array.isArray(data.choices)) {
      throw new ProviderError("unknown", `Unexpected response from ${url}: ${res.text.slice(0, 200)}`);
    }
    const msg = data.choices[0]?.message;
    let text = "";
    if (typeof msg?.content === "string") text = msg.content;
    else if (Array.isArray(msg?.content)) text = msg.content.map((c) => (c.type === "text" || !c.type ? (c.text ?? "") : "")).join("");
    else if (typeof msg?.refusal === "string") text = msg.refusal;
    // Separate reasoning fields (e.g. reasoning_content) stay in raw only.
    return {
      text,
      usage: { inputTokens: data.usage?.prompt_tokens, outputTokens: data.usage?.completion_tokens },
      latencyMs: res.latencyMs,
      raw: data,
      truncated: data.choices[0]?.finish_reason === "length",
    };
  }
}
