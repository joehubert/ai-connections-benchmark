// Anthropic Messages API adapter (8.2), via @anthropic-ai/sdk.
import Anthropic from "@anthropic-ai/sdk";
import { ProviderError } from "@/engine/ports";
import type { ChatAdapter, ChatRequest, ChatResponse } from "@/engine/ports";
import type { ResolvedModelProfile } from "@/engine/types";
import { mergeParams, parseRetryAfter, redact, requireKey, statusToKind } from "./http";
import type { AdapterOptions } from "./http";

export class AnthropicChatAdapter implements ChatAdapter {
  private client: Anthropic | null = null;
  constructor(
    private readonly profile: ResolvedModelProfile,
    private readonly opts: AdapterOptions = {},
  ) {}

  private getClient(): Anthropic {
    if (!this.client) {
      this.client = new Anthropic({
        apiKey: requireKey(this.profile.apiKey, "Anthropic"),
        baseURL: this.profile.baseUrl ?? undefined,
        timeout: this.profile.timeoutMs,
        maxRetries: 0, // retries are handled by the engine (6.8)
        ...(this.opts.fetchImpl ? { fetch: this.opts.fetchImpl } : {}),
      });
    }
    return this.client;
  }

  buildBody(req: ChatRequest): Record<string, unknown> {
    const p = this.profile;
    const body: Record<string, unknown> = {
      model: p.model,
      system: req.system,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      max_tokens: p.maxOutputTokens,
    };
    // Note: current API versions reject sampling parameters; only sent when the profile sets one.
    if (p.temperature !== null && p.temperature !== undefined) body.temperature = p.temperature;
    return mergeParams(body, p.extraParams);
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    const started = performance.now();
    let msg: Anthropic.Message;
    try {
      msg = (await this.getClient().messages.create(this.buildBody(req) as unknown as Anthropic.MessageCreateParamsNonStreaming, {
        signal: req.signal,
      })) as Anthropic.Message;
    } catch (e) {
      throw mapAnthropicError(e, this.profile.apiKey, req.signal);
    }
    // Only text blocks; thinking blocks stay in raw.
    const text = msg.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    return {
      text,
      usage: { inputTokens: msg.usage?.input_tokens, outputTokens: msg.usage?.output_tokens },
      latencyMs: Math.round(performance.now() - started),
      raw: msg,
      truncated: msg.stop_reason === "max_tokens",
    };
  }
}

function mapAnthropicError(e: unknown, apiKey: string | null, signal?: AbortSignal): Error {
  if (e instanceof ProviderError) return e;
  if (e instanceof Anthropic.APIUserAbortError || signal?.aborted) {
    return Object.assign(new Error("Request aborted"), { name: "AbortError" });
  }
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError("timeout", "Request timed out");
  if (e instanceof Anthropic.APIConnectionError) return new ProviderError("network", redact(`Network error: ${e.message}`, apiKey));
  if (e instanceof Anthropic.APIError && typeof e.status === "number") {
    const headers = e.headers as Headers | undefined;
    return new ProviderError(statusToKind(e.status), redact(`HTTP ${e.status}: ${e.message}`, apiKey), {
      status: e.status,
      retryAfterMs: parseRetryAfter(headers?.get?.("retry-after")),
    });
  }
  return new ProviderError("unknown", redact(e instanceof Error ? e.message : String(e), apiKey));
}
