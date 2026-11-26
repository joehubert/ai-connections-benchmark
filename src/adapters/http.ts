// Shared HTTP helpers for adapters: timeouts, abort, error mapping to ProviderError (8.1).
import { ProviderError } from "@/engine/ports";
import type { ProviderErrorKind } from "@/engine/ports";

export type FetchLike = typeof fetch;

export interface AdapterOptions {
  fetchImpl?: FetchLike;
}

export function statusToKind(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 408) return "timeout";
  if (status === 429) return "rate_limit";
  if (status >= 500) return "server";
  if (status >= 400) return "bad_request";
  return "unknown";
}

export function parseRetryAfter(value: string | null | undefined): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

/** Remove the API key (and anything key-shaped) from text that may reach logs or the UI. */
export function redact(text: string, apiKey: string | null | undefined): string {
  let out = text;
  if (apiKey && apiKey.length >= 4) out = out.split(apiKey).join("***");
  return out.replace(/\b(sk|key|AIza)[-_A-Za-z0-9*]{12,}/g, "***");
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Merge extraParams into a request body; nested plain objects merge, other values replace. */
export function mergeParams<T extends Record<string, unknown>>(body: T, extra: Record<string, unknown> | null | undefined): T {
  if (!extra) return body;
  const out: Record<string, unknown> = { ...body };
  for (const [k, v] of Object.entries(extra)) {
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? mergeParams(out[k] as Record<string, unknown>, v) : v;
  }
  return out as T;
}

function errorMessageFromBody(text: string): string {
  try {
    const j = JSON.parse(text);
    const m = j?.error?.message ?? j?.message ?? j?.detail ?? (typeof j?.error === "string" ? j.error : null);
    if (typeof m === "string") return m;
  } catch {
    /* not JSON */
  }
  return text.slice(0, 500);
}

export interface PostResult {
  status: number;
  text: string;
  json: unknown;
  latencyMs: number;
}

/**
 * POST JSON with a timeout and caller abort signal. Throws ProviderError on transport
 * failures and non-2xx responses; rethrows AbortError when the caller aborted.
 */
export async function postJson(
  url: string,
  body: unknown,
  opts: { headers: Record<string, string>; timeoutMs: number; signal?: AbortSignal; fetchImpl?: FetchLike; apiKey?: string | null },
): Promise<PostResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const started = performance.now();
  let res: Response;
  let text: string;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...opts.headers },
      body: JSON.stringify(body),
      signal,
    });
    text = await res.text();
  } catch (e) {
    if (opts.signal?.aborted) throw Object.assign(new Error("Request aborted"), { name: "AbortError" });
    if (timeout.aborted) throw new ProviderError("timeout", `Request timed out after ${opts.timeoutMs} ms`);
    const msg = e instanceof Error ? e.message : String(e);
    throw new ProviderError("network", redact(`Network error: ${msg}`, opts.apiKey));
  }
  const latencyMs = Math.round(performance.now() - started);
  if (!res.ok) {
    throw new ProviderError(statusToKind(res.status), redact(`HTTP ${res.status}: ${errorMessageFromBody(text)}`, opts.apiKey), {
      status: res.status,
      retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
    });
  }
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, text, json, latencyMs };
}

export function requireKey(apiKey: string | null, providerLabel: string): string {
  if (!apiKey) throw new ProviderError("auth", `No API key configured for this ${providerLabel} profile`);
  return apiKey;
}

export function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
