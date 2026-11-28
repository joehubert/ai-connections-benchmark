// Interfaces the engine depends on (sections 8.1, 8.4). Concrete adapters live in src/adapters.
import type { ChatMessage, Usage } from "./types";

export interface ChatRequest {
  system: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
}

export interface ChatResponse {
  text: string;
  usage?: Usage;
  latencyMs: number;
  raw: unknown;
  /** True when the provider stopped because it hit the output token limit. */
  truncated?: boolean;
}

export interface ChatAdapter {
  complete(req: ChatRequest): Promise<ChatResponse>;
}

export interface JudgeInput {
  officialCategory: string;
  proposedConnection: string;
  signal?: AbortSignal;
}

export interface JudgeResult {
  verdict: "yes" | "no";
  rationale: string | null;
  confidence: number | null;
  probabilities: Record<string, number> | null;
  requestSent: unknown;
  rawResponse: string;
  raw: unknown;
  usage?: Usage;
  latencyMs: number;
  /** Version reported by the judge service (Jev), else null. */
  modelVersion?: string | null;
}

export interface JudgeAdapter {
  /** File name of the judge prompt in prompts/ (recorded in the log). */
  readonly promptFile: string;
  /** SHA-256 of that prompt's text. */
  readonly promptSha256: string;
  judge(input: JudgeInput): Promise<JudgeResult>; // throws JudgeParseError or ProviderError
}

export type ProviderErrorKind = "timeout" | "rate_limit" | "server" | "auth" | "bad_request" | "network" | "unknown";

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status: number | null;
  readonly retryAfterMs: number | null;
  constructor(kind: ProviderErrorKind, message: string, opts: { status?: number | null; retryAfterMs?: number | null } = {}) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
    this.status = opts.status ?? null;
    this.retryAfterMs = opts.retryAfterMs ?? null;
  }
  get retryable(): boolean {
    return this.kind !== "auth" && this.kind !== "bad_request";
  }
}

export class JudgeParseError extends Error {
  readonly requestSent: unknown;
  readonly rawResponse: string;
  readonly latencyMs: number | null;
  readonly usage: Usage | undefined;
  constructor(message: string, opts: { requestSent: unknown; rawResponse: string; latencyMs?: number; usage?: Usage }) {
    super(message);
    this.name = "JudgeParseError";
    this.requestSent = opts.requestSent;
    this.rawResponse = opts.rawResponse;
    this.latencyMs = opts.latencyMs ?? null;
    this.usage = opts.usage;
  }
}

export function isAbortError(e: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return e instanceof Error && (e.name === "AbortError" || e.name === "APIUserAbortError");
}
