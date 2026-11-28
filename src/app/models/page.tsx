"use client";

import { useCallback, useEffect, useState } from "react";
import { api, Badge, ErrorBox } from "@/components/ui";
import { DECISION_SPEC_KEY } from "@/adapters/decision/spec";
import { DECISION_SPECS } from "@/adapters/decision/presets";
import { PROVIDER_LIST, PROVIDER_META, isJudgeOnly } from "@/engine/providers";
import type { Provider } from "@/engine/types";

interface Profile {
  id: string;
  name: string;
  provider: string;
  model: string;
  baseUrl: string | null;
  apiKeySet: boolean;
  apiKeyHint: string | null;
  apiKeyEnv: string | null;
  temperature: number | null;
  maxOutputTokens: number;
  timeoutMs: number;
  extraParams: Record<string, unknown>;
}

interface TestResult {
  ok: boolean;
  latencyMs: number;
  reply: string | null;
  error: { kind: string; message: string; status: number | null } | null;
}

interface FormState {
  id: string | null;
  name: string;
  provider: string;
  model: string;
  baseUrl: string;
  apiKey: string;
  clearKey: boolean;
  apiKeyEnv: string;
  temperature: string;
  maxOutputTokens: string;
  timeoutMs: string;
  extraParams: string;
  decisionSpec: string;
  keySet: boolean;
  keyHint: string | null;
}

const EMPTY: FormState = {
  id: null,
  name: "",
  provider: "openai",
  model: "",
  baseUrl: "",
  apiKey: "",
  clearKey: false,
  apiKeyEnv: "",
  temperature: "",
  maxOutputTokens: "16000",
  timeoutMs: "300000",
  extraParams: "{}",
  decisionSpec: "",
  keySet: false,
  keyHint: null,
};

function toForm(p: Profile): FormState {
  const { [DECISION_SPEC_KEY]: spec, ...rest } = p.extraParams;
  return {
    id: p.id,
    name: p.name,
    provider: p.provider,
    model: p.model,
    baseUrl: p.baseUrl ?? "",
    apiKey: "",
    clearKey: false,
    apiKeyEnv: p.apiKeyEnv ?? "",
    temperature: p.temperature === null ? "" : String(p.temperature),
    maxOutputTokens: String(p.maxOutputTokens),
    timeoutMs: String(p.timeoutMs),
    extraParams: JSON.stringify(rest, null, 2),
    decisionSpec: spec === undefined ? "" : JSON.stringify(spec, null, 2),
    keySet: p.apiKeySet,
    keyHint: p.apiKeyHint,
  };
}

export default function ModelsPage() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [encryption, setEncryption] = useState(true);
  const [form, setForm] = useState<FormState | null>(null);
  const [baseline, setBaseline] = useState<FormState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult | "running">>({});

  const load = useCallback(() => {
    api<{ models: Profile[]; encryptionAvailable: boolean }>("/api/models").then(
      (d) => {
        setProfiles(d.models);
        setEncryption(d.encryptionAvailable);
      },
      (e) => setError(e.message),
    );
  }, []);
  useEffect(load, [load]);

  const openForm = (f: FormState | null) => {
    setForm(f);
    setBaseline(f);
    setFormError(null);
  };
  const dirty = form !== null && JSON.stringify(form) !== JSON.stringify(baseline);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  async function save() {
    if (!form) return;
    setFormError(null);
    let extraParams: unknown;
    try {
      extraParams = form.extraParams.trim() ? JSON.parse(form.extraParams) : {};
    } catch {
      setFormError("Extra params must be valid JSON.");
      return;
    }
    if (form.provider === "decision_custom") {
      try {
        extraParams = { ...(extraParams as Record<string, unknown>), [DECISION_SPEC_KEY]: JSON.parse(form.decisionSpec) };
      } catch {
        setFormError("Decision spec must be valid JSON.");
        return;
      }
    }
    const body: Record<string, unknown> = {
      name: form.name,
      provider: form.provider,
      model: form.model,
      baseUrl: form.baseUrl.trim() || null,
      apiKeyEnv: form.apiKeyEnv.trim() || null,
      temperature: form.temperature.trim() === "" ? null : Number(form.temperature),
      maxOutputTokens: form.maxOutputTokens.trim() === "" ? null : Number(form.maxOutputTokens),
      timeoutMs: form.timeoutMs.trim() === "" ? null : Number(form.timeoutMs),
      extraParams,
    };
    if (form.apiKey.trim()) body.apiKey = form.apiKey.trim();
    else if (form.clearKey) body.apiKey = null;
    try {
      if (form.id) await api(`/api/models/${form.id}`, { method: "PUT", json: body });
      else await api("/api/models", { method: "POST", json: body });
      openForm(null);
      load();
    } catch (e) {
      setFormError((e as Error).message);
    }
  }

  async function remove(p: Profile) {
    if (!confirm(`Delete profile "${p.name}"? Past games keep their snapshot.`)) return;
    try {
      await api(`/api/models/${p.id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function test(p: Profile) {
    setTests((t) => ({ ...t, [p.id]: "running" }));
    try {
      const r = await api<TestResult>(`/api/models/${p.id}/test`, { method: "POST" });
      setTests((t) => ({ ...t, [p.id]: r }));
    } catch (e) {
      setTests((t) => ({ ...t, [p.id]: { ok: false, latencyMs: 0, reply: null, error: { kind: "request", message: (e as Error).message, status: null } } }));
    }
  }

  const meta = form ? PROVIDER_META[form.provider as Provider] : null;
  const judgeOnly = meta?.judgeOnly ?? false;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Model profiles</h1>
        <button
          className="btn btn-primary"
          disabled={dirty}
          title={dirty ? "Save or cancel your current changes first" : undefined}
          onClick={() => openForm({ ...EMPTY })}
        >
          Add profile
        </button>
      </div>
      {!encryption && (
        <div className="rounded border border-yellow-300 bg-yellow-50 px-3 py-2 text-sm text-yellow-900">
          <b>APP_ENCRYPTION_KEY is not set.</b> API keys can&apos;t be saved. Set it (32 bytes, base64, e.g.{" "}
          <code>openssl rand -base64 32</code>) and restart, or use an environment variable name for the key instead.
        </div>
      )}
      <ErrorBox error={error} />

      {form && (
        <div className="card space-y-3">
          <h2 className="font-semibold">{form.id ? `Edit "${form.name}"` : "New profile"}</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label className="label" htmlFor="f-name">Name</label>
              <input id="f-name" autoComplete="off" data-1p-ignore data-lpignore="true" data-form-type="other" className="input" value={form.name} onChange={(e) => set("name", e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="f-provider">Provider</label>
              <select id="f-provider" className="input" value={form.provider} onChange={(e) => set("provider", e.target.value)}>
                {PROVIDER_LIST.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="f-model">Model</label>
              <input id="f-model" autoComplete="off" data-1p-ignore data-lpignore="true" data-form-type="other" className="input" placeholder={meta?.modelHint} value={form.model} onChange={(e) => set("model", e.target.value)} />
            </div>
            {meta?.baseUrlPrimary ? (
              <div>
                <label className="label" htmlFor="f-base">Base URL{form.provider === "openai_compatible" ? " (required)" : ""}</label>
                <input
                  id="f-base" autoComplete="off" data-1p-ignore data-lpignore="true" data-form-type="other"
                  className="input"
                  placeholder={meta?.defaultBaseUrl ?? "http://localhost:11434/v1"}
                  value={form.baseUrl}
                  onChange={(e) => set("baseUrl", e.target.value)}
                />
              </div>
            ) : (
              <div />
            )}
            {form.provider !== "mock" && (
              <>
                <div>
                  <label className="label" htmlFor="f-key">API key</label>
                  <input
                    id="f-key"
                    type="password"
                    name="model-api-key"
                    autoComplete="new-password"
                    data-1p-ignore
                    data-lpignore="true"
                    data-form-type="other"
                    className="input"
                    disabled={!encryption}
                    placeholder={form.keySet ? `key set (${form.keyHint}) — leave blank to keep` : encryption ? "" : "unavailable: APP_ENCRYPTION_KEY not set"}
                    value={form.apiKey}
                    onChange={(e) => set("apiKey", e.target.value)}
                  />
                  {form.keySet && (
                    <label className="mt-1 flex items-center gap-1 text-xs text-gray-600">
                      <input type="checkbox" checked={form.clearKey} onChange={(e) => set("clearKey", e.target.checked)} /> Clear stored key
                    </label>
                  )}
                </div>
                <div>
                  <label className="label" htmlFor="f-env">…or API key environment variable</label>
                  <input
                    id="f-env" autoComplete="off" data-1p-ignore data-lpignore="true" data-form-type="other"
                    className="input"
                    placeholder={meta?.keyEnvHint}
                    value={form.apiKeyEnv}
                    onChange={(e) => set("apiKeyEnv", e.target.value)}
                  />
                </div>
              </>
            )}
            {!judgeOnly && (
              <>
                <div>
                  <label className="label" htmlFor="f-temp">Temperature (blank = don&apos;t send)</label>
                  <input id="f-temp" className="input" inputMode="decimal" value={form.temperature} onChange={(e) => set("temperature", e.target.value)} />
                </div>
                <div>
                  <label className="label" htmlFor="f-max">Max output tokens</label>
                  <input id="f-max" className="input" inputMode="numeric" value={form.maxOutputTokens} onChange={(e) => set("maxOutputTokens", e.target.value)} />
                </div>
              </>
            )}
            <div>
              <label className="label" htmlFor="f-timeout">Timeout (ms)</label>
              <input id="f-timeout" className="input" inputMode="numeric" value={form.timeoutMs} onChange={(e) => set("timeoutMs", e.target.value)} />
            </div>
            {!meta?.baseUrlPrimary && (
              <div>
                <label className="label" htmlFor="f-base2">Base URL override (optional)</label>
                <input id="f-base2" className="input" value={form.baseUrl} onChange={(e) => set("baseUrl", e.target.value)} />
              </div>
            )}
          </div>
          {form.provider === "decision_custom" && (
            <div>
              <div className="flex items-center justify-between">
                <label className="label" htmlFor="f-spec">Decision API spec (JSON: url, auth, body template, response paths)</label>
                <select
                  className="input w-auto text-xs"
                  value=""
                  onChange={(e) => {
                    const spec = DECISION_SPECS[e.target.value as Provider];
                    if (spec) set("decisionSpec", JSON.stringify(spec, null, 2));
                  }}
                >
                  <option value="">Start from preset…</option>
                  {PROVIDER_LIST.filter((p) => p.judgeOnly && p.id !== "decision_custom").map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
              </div>
              <textarea id="f-spec" className="input font-mono" rows={14} value={form.decisionSpec} onChange={(e) => set("decisionSpec", e.target.value)} />
            </div>
          )}
          <div>
            <label className="label" htmlFor="f-extra">
              Extra params (JSON merged into the request body{form.provider === "mock" ? '; mock script goes in "script"' : ""})
            </label>
            <textarea id="f-extra" className="input font-mono" rows={5} value={form.extraParams} onChange={(e) => set("extraParams", e.target.value)} />
          </div>
          <ErrorBox error={formError} />
          <div className="flex gap-2">
            <button className="btn btn-primary" onClick={save}>Save</button>
            <button className="btn" onClick={() => openForm(null)}>Cancel</button>
          </div>
        </div>
      )}

      <div className="card">
        <table className="data">
          <thead>
            <tr>
              <th>Name</th>
              <th>Provider</th>
              <th>Model</th>
              <th>Key</th>
              <th>Settings</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {profiles.map((p) => {
              const t = tests[p.id];
              return (
                <tr key={p.id}>
                  <td className="font-medium">{p.name}</td>
                  <td>
                    {p.provider}
                    {isJudgeOnly(p.provider) && <Badge className="ml-1 bg-gray-100 text-gray-600">judge only</Badge>}
                  </td>
                  <td className="font-mono text-xs">
                    {p.model}
                    {p.baseUrl && <div className="text-gray-500">{p.baseUrl}</div>}
                  </td>
                  <td className="text-xs">
                    {p.apiKeySet ? `key set (${p.apiKeyHint})` : p.apiKeyEnv ? `env: ${p.apiKeyEnv}` : "—"}
                  </td>
                  <td className="text-xs text-gray-600">
                    {!isJudgeOnly(p.provider) && <>temp {p.temperature ?? "—"} · max {p.maxOutputTokens} · </>}
                    timeout {p.timeoutMs / 1000}s
                  </td>
                  <td className="space-y-1 text-right">
                    <div className="flex justify-end gap-1">
                      <button className="btn" onClick={() => test(p)} disabled={t === "running"}>
                        {t === "running" ? "Testing…" : "Test"}
                      </button>
                      <button className="btn" onClick={() => openForm(toForm(p))}>Edit</button>
                      <button className="btn btn-danger" onClick={() => remove(p)}>Delete</button>
                    </div>
                    {t && t !== "running" && (
                      <div className={`max-w-md text-left text-xs ${t.ok ? "text-green-700" : "text-red-700"}`}>
                        {t.ok ? `✓ OK in ${t.latencyMs} ms — reply: ` : `✗ ${t.error?.kind}: ${t.error?.message}`}
                        {t.ok && <code className="break-all">{(t.reply ?? "").slice(0, 200)}</code>}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
