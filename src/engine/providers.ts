// Provider metadata: one table instead of scattered provider checks. No Node/DB imports (used by the UI too).
import type { Provider } from "./types";

export interface ProviderMeta {
  label: string;
  /** Judge-only providers (decision models) cannot play. */
  judgeOnly: boolean;
  /** Needs an API key (stored or via env var). */
  keyed: boolean;
  defaultModel?: string;
  defaultBaseUrl?: string;
  keyEnvHint: string;
  modelHint: string;
  /** Shows a base URL input up front (otherwise it's an optional override). */
  baseUrlPrimary?: boolean;
}

export const PROVIDER_META: Record<Provider, ProviderMeta> = {
  openai: { label: "OpenAI", judgeOnly: false, keyed: true, keyEnvHint: "e.g. OPENAI_API_KEY", modelHint: "e.g. gpt-5" },
  anthropic: {
    label: "Anthropic",
    judgeOnly: false,
    keyed: true,
    keyEnvHint: "e.g. ANTHROPIC_API_KEY",
    modelHint: "e.g. claude-opus-5-5 (leave temperature empty)",
  },
  google: { label: "Google Gemini", judgeOnly: false, keyed: true, keyEnvHint: "e.g. GEMINI_API_KEY", modelHint: "e.g. gemini-2.5-pro" },
  openai_compatible: {
    label: "OpenAI-compatible (Ollama, vLLM, LM Studio, …)",
    judgeOnly: false,
    keyed: false,
    keyEnvHint: "e.g. OPENAI_API_KEY",
    modelHint: "e.g. llama3.1:8b",
    baseUrlPrimary: true,
  },
  typesafe: {
    label: "TypeSafe Jev (judge only)",
    judgeOnly: true,
    keyed: true,
    defaultModel: "jev-latest",
    defaultBaseUrl: "https://api.typesafe.ai",
    keyEnvHint: "TYPESAFE_API_KEY",
    modelHint: "jev-latest",
    baseUrlPrimary: true,
  },
  google_decision: {
    label: "Google Gemini Decision (judge only)",
    judgeOnly: true,
    keyed: true,
    defaultModel: "gemini-decision-1",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyEnvHint: "GEMINI_API_KEY",
    modelHint: "gemini-decision-1",
    baseUrlPrimary: true,
  },
  openai_decision: {
    label: "OpenAI Decisions (judge only)",
    judgeOnly: true,
    keyed: true,
    defaultModel: "gpt-6-luna",
    defaultBaseUrl: "https://api.openai.com/v1",
    keyEnvHint: "OPENAI_API_KEY",
    modelHint: "gpt-6-luna",
    baseUrlPrimary: true,
  },
  decision_custom: {
    label: "Custom decision API (judge only)",
    judgeOnly: true,
    keyed: true,
    defaultModel: "custom",
    keyEnvHint: "e.g. MY_DECISION_API_KEY",
    modelHint: "value substituted for $model",
    baseUrlPrimary: true,
  },
  mock: { label: "Mock (no network)", judgeOnly: false, keyed: false, keyEnvHint: "", modelHint: "mock", defaultModel: "mock" },
};

export const PROVIDER_LIST = (Object.keys(PROVIDER_META) as Provider[]).map((id) => ({ id, ...PROVIDER_META[id] }));

export const isJudgeOnly = (p: string): boolean => PROVIDER_META[p as Provider]?.judgeOnly ?? false;
