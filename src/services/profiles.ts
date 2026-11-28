import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { createAdapter, createJudgeAdapter } from "@/adapters";
import type { DecisionJudge } from "@/adapters/decision/judge";
import { DECISION_SPEC_KEY, DecisionSpecSchema } from "@/adapters/decision/spec";
import { PROVIDER_META } from "@/engine/providers";
import { getDb, schema } from "@/db";
import { ProviderError } from "@/engine/ports";
import { ModelProfileCreateSchema, ModelProfileUpdateSchema } from "@/engine/schemas";
import type { ProfileSnapshot, Provider, ResolvedModelProfile } from "@/engine/types";
import { redact } from "@/adapters/http";
import { decryptSecret, encryptSecret } from "./crypto";
import { ApiError, notFound } from "./errors";

type Row = typeof schema.modelProfiles.$inferSelect;

// Reasoning models spend thinking tokens against this limit, so it must leave room for the answer.
export const DEFAULT_MAX_OUTPUT_TOKENS = 16000;
export const DEFAULT_TIMEOUT_MS = 300000;

export interface PublicProfile {
  id: string;
  name: string;
  provider: Provider;
  model: string;
  baseUrl: string | null;
  apiKeySet: boolean;
  apiKeyHint: string | null;
  apiKeyEnv: string | null;
  temperature: number | null;
  maxOutputTokens: number;
  timeoutMs: number;
  extraParams: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

const ExtraParamsSchema = z.record(z.string(), z.unknown());

function parseExtra(text: string): Record<string, unknown> {
  return ExtraParamsSchema.parse(JSON.parse(text));
}

export function toPublic(r: Row): PublicProfile {
  return {
    id: r.id,
    name: r.name,
    provider: r.provider as Provider,
    model: r.model,
    baseUrl: r.baseUrl,
    apiKeySet: r.apiKeyEncrypted !== null,
    apiKeyHint: r.apiKeyHint ? `••••${r.apiKeyHint}` : null,
    apiKeyEnv: r.apiKeyEnv,
    temperature: r.temperature,
    maxOutputTokens: r.maxOutputTokens,
    timeoutMs: r.timeoutMs,
    extraParams: parseExtra(r.extraParams),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export function snapshotOf(r: Row): ProfileSnapshot {
  return {
    profileId: r.id,
    name: r.name,
    provider: r.provider as Provider,
    model: r.model,
    baseUrl: r.baseUrl,
    temperature: r.temperature,
    maxOutputTokens: r.maxOutputTokens,
    timeoutMs: r.timeoutMs,
    extraParams: parseExtra(r.extraParams),
  };
}

function getRow(id: string): Row {
  const r = getDb().select().from(schema.modelProfiles).where(eq(schema.modelProfiles.id, id)).get();
  if (!r) throw notFound("Model profile", id);
  return r;
}

export function listProfiles(): PublicProfile[] {
  return getDb().select().from(schema.modelProfiles).orderBy(asc(schema.modelProfiles.name)).all().map(toPublic);
}

export function getProfile(id: string): PublicProfile {
  return toPublic(getRow(id));
}

export function getProfileRow(id: string): Row {
  return getRow(id);
}

interface Normalised {
  name: string;
  provider: Provider;
  model: string;
  baseUrl: string | null;
  apiKeyEnv: string | null;
  temperature: number | null;
  maxOutputTokens: number;
  timeoutMs: number;
  extraParams: Record<string, unknown>;
}

/** Apply defaults and cross-field rules (5.1, 5.3). */
function normalise(v: Partial<Normalised> & { name: string; provider: Provider }, hasStoredKey: boolean): Normalised {
  const provider = v.provider;
  let model = v.model?.trim() ?? "";
  let baseUrl = v.baseUrl?.trim() || null;
  const meta = PROVIDER_META[provider];
  if (meta.judgeOnly) baseUrl ||= meta.defaultBaseUrl ?? null;
  model ||= meta.defaultModel ?? "";
  if (provider === "decision_custom") {
    const parsed = DecisionSpecSchema.safeParse(v.extraParams?.[DECISION_SPEC_KEY]);
    if (!parsed.success) {
      throw new ApiError(
        400,
        "validation_error",
        `A decision_custom profile needs a valid extraParams.${DECISION_SPEC_KEY}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      );
    }
  }
  if (!model) throw new ApiError(400, "validation_error", "model is required");
  if (provider === "openai_compatible" && !baseUrl) {
    throw new ApiError(400, "validation_error", "baseUrl is required for openai_compatible profiles");
  }
  const apiKeyEnv = v.apiKeyEnv?.trim() || null;
  if (meta.keyed && !hasStoredKey && !apiKeyEnv) {
    throw new ApiError(400, "validation_error", `A ${provider} profile needs an apiKey or apiKeyEnv`);
  }
  return {
    name: v.name.trim(),
    provider,
    model,
    baseUrl,
    apiKeyEnv,
    // decision models ignore temperature / maxOutputTokens (5.3)
    temperature: meta.judgeOnly ? null : (v.temperature ?? null),
    maxOutputTokens: v.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    timeoutMs: v.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    extraParams: v.extraParams ?? {},
  };
}

function nameTaken(name: string, exceptId?: string): boolean {
  const r = getDb().select({ id: schema.modelProfiles.id }).from(schema.modelProfiles).where(eq(schema.modelProfiles.name, name)).get();
  return !!r && r.id !== exceptId;
}

function keyFields(apiKey: string): { apiKeyEncrypted: string; apiKeyHint: string } {
  return { apiKeyEncrypted: encryptSecret(apiKey), apiKeyHint: apiKey.slice(-4) };
}

export function createProfile(body: unknown): PublicProfile {
  const input = ModelProfileCreateSchema.parse(body);
  const apiKey = input.apiKey?.trim() || null;
  const n = normalise(
    {
      ...input,
      model: input.model,
      baseUrl: input.baseUrl ?? null,
      apiKeyEnv: input.apiKeyEnv ?? null,
      temperature: input.temperature ?? null,
      maxOutputTokens: input.maxOutputTokens ?? undefined,
      timeoutMs: input.timeoutMs ?? undefined,
      extraParams: input.extraParams ?? undefined,
    },
    apiKey !== null,
  );
  if (nameTaken(n.name)) throw new ApiError(409, "conflict", `A profile named "${n.name}" already exists`);
  const now = new Date().toISOString();
  const row: Row = {
    id: randomUUID(),
    ...n,
    extraParams: JSON.stringify(n.extraParams),
    apiKeyEncrypted: null,
    apiKeyHint: null,
    ...(apiKey ? keyFields(apiKey) : {}),
    createdAt: now,
    updatedAt: now,
  };
  getDb().insert(schema.modelProfiles).values(row).run();
  return toPublic(row);
}

export function updateProfile(id: string, body: unknown): PublicProfile {
  const existing = getRow(id);
  const input = ModelProfileUpdateSchema.parse(body);
  const cur = toPublic(existing);
  // apiKey: omitted keeps, null/"" clears, string replaces.
  let keyUpdate: { apiKeyEncrypted: string | null; apiKeyHint: string | null } | null = null;
  if (input.apiKey === null || (typeof input.apiKey === "string" && !input.apiKey.trim())) {
    keyUpdate = { apiKeyEncrypted: null, apiKeyHint: null };
  } else if (typeof input.apiKey === "string") {
    keyUpdate = keyFields(input.apiKey.trim());
  }
  const hasKey = keyUpdate ? keyUpdate.apiKeyEncrypted !== null : existing.apiKeyEncrypted !== null;
  const pick = <K extends keyof typeof input>(k: K, fallback: unknown) => (k in input && input[k] !== undefined ? input[k] : fallback);
  const n = normalise(
    {
      name: (pick("name", cur.name) as string) ?? cur.name,
      provider: (pick("provider", cur.provider) as Provider) ?? cur.provider,
      model: pick("model", cur.model) as string,
      baseUrl: pick("baseUrl", cur.baseUrl) as string | null,
      apiKeyEnv: pick("apiKeyEnv", cur.apiKeyEnv) as string | null,
      temperature: pick("temperature", cur.temperature) as number | null,
      maxOutputTokens: (pick("maxOutputTokens", cur.maxOutputTokens) as number | null) ?? undefined,
      timeoutMs: (pick("timeoutMs", cur.timeoutMs) as number | null) ?? undefined,
      extraParams: (pick("extraParams", cur.extraParams) as Record<string, unknown> | null) ?? undefined,
    },
    hasKey,
  );
  if (nameTaken(n.name, id)) throw new ApiError(409, "conflict", `A profile named "${n.name}" already exists`);
  const updated: Row = {
    ...existing,
    ...n,
    extraParams: JSON.stringify(n.extraParams),
    ...(keyUpdate ?? {}),
    updatedAt: new Date().toISOString(),
  };
  getDb().update(schema.modelProfiles).set(updated).where(eq(schema.modelProfiles.id, id)).run();
  return toPublic(updated);
}

export function deleteProfile(id: string): void {
  getRow(id);
  getDb().delete(schema.modelProfiles).where(eq(schema.modelProfiles.id, id)).run();
}

/** Resolve the API key (decrypt, or read the named env var). Server-only. */
export function resolveProfile(r: Row): ResolvedModelProfile {
  let apiKey: string | null = null;
  if (r.apiKeyEncrypted) apiKey = decryptSecret(r.apiKeyEncrypted);
  else if (r.apiKeyEnv) apiKey = process.env[r.apiKeyEnv]?.trim() || null;
  return { ...snapshotOf(r), apiKey };
}

export interface TestResult {
  ok: boolean;
  latencyMs: number;
  reply: string | null;
  error: { kind: string; message: string; status: number | null } | null;
}

/** Connection test (5.2). */
export async function testProfile(id: string): Promise<TestResult> {
  const row = getRow(id);
  const started = performance.now();
  let profile: ResolvedModelProfile | null = null;
  try {
    profile = resolveProfile(row);
    if (PROVIDER_META[profile.provider].keyed && !profile.apiKey) {
      throw new ProviderError(
        "auth",
        row.apiKeyEnv ? `Environment variable ${row.apiKeyEnv} is not set` : "No API key configured for this profile",
      );
    }
    let reply: string;
    if (PROVIDER_META[profile.provider].judgeOnly) {
      const judge = createJudgeAdapter(profile) as DecisionJudge;
      const r = await judge.testConnection();
      reply = r.text;
    } else {
      const r = await createAdapter(profile).complete({
        system: "You are a connection test. Follow the instruction exactly.",
        messages: [{ role: "user", content: "Reply with the word OK." }],
      });
      reply = r.text;
    }
    return { ok: true, latencyMs: Math.round(performance.now() - started), reply: redact(reply, profile.apiKey), error: null };
  } catch (e) {
    const message = redact(e instanceof Error ? e.message : String(e), profile?.apiKey);
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      reply: null,
      error: { kind: e instanceof ProviderError ? e.kind : e instanceof ApiError ? e.code : "unknown", message, status: e instanceof ProviderError ? e.status : null },
    };
  }
}
