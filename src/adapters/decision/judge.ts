// Generic decision-model judge: renders a DecisionSpec, POSTs it, and maps the answer to a JudgeResult.
import { JudgeParseError, ProviderError } from "@/engine/ports";
import type { JudgeAdapter, JudgeInput, JudgeResult } from "@/engine/ports";
import { decisionEvidence, sha256 } from "@/engine/prompts";
import { DecisionQuestionFileSchema } from "@/engine/schemas";
import type { ResolvedModelProfile } from "@/engine/types";
import { mergeParams, postJson, requireKey, trimSlash } from "../http";
import type { AdapterOptions } from "../http";
import { DECISION_SPECS } from "./presets";
import { DECISION_SPEC_KEY, DecisionSpecSchema } from "./spec";
import type { DecisionSpec } from "./spec";
import { getPath, renderTemplate } from "./template";

export interface DecisionQuestion {
  questionId: string;
  type: string;
  instructions: string;
  criteria: Record<string, string>;
}

/** The spec for a profile: its preset, or (custom) the one stored in extraParams.decisionSpec. */
export function specForProfile(profile: Pick<ResolvedModelProfile, "provider" | "extraParams">): DecisionSpec {
  if (profile.provider === "decision_custom") {
    return DecisionSpecSchema.parse(profile.extraParams?.[DECISION_SPEC_KEY]);
  }
  const spec = DECISION_SPECS[profile.provider];
  if (!spec) throw new Error(`${profile.provider} is not a decision-model provider`);
  return spec;
}

const asNumber = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export class DecisionJudge implements JudgeAdapter {
  readonly promptFile = "judge_decision.json";
  readonly promptSha256: string;
  private readonly question: DecisionQuestion;
  private readonly spec: DecisionSpec;

  constructor(
    private readonly profile: ResolvedModelProfile,
    questionFileText: string,
    private readonly opts: AdapterOptions = {},
  ) {
    this.promptSha256 = sha256(questionFileText);
    this.question = DecisionQuestionFileSchema.parse(JSON.parse(questionFileText));
    this.spec = specForProfile(profile);
  }

  private vars(evidence: string, q: DecisionQuestion) {
    return {
      model: this.profile.model,
      baseUrl: trimSlash(this.profile.baseUrl ?? ""),
      evidence,
      questionId: q.questionId,
      instructions: q.instructions,
      criteria: q.criteria,
      choices: Object.entries(q.criteria).map(([value, description]) => ({ value, description })),
    };
  }

  buildRequest(evidence: string, q: DecisionQuestion = this.question): { url: string; body: Record<string, unknown> } {
    const vars = this.vars(evidence, q);
    const { [DECISION_SPEC_KEY]: _spec, ...extra } = this.profile.extraParams ?? {};
    void _spec;
    return {
      url: String(renderTemplate(this.spec.url, vars)),
      body: mergeParams(renderTemplate(this.spec.body, vars) as Record<string, unknown>, extra),
    };
  }

  private async post(req: { url: string; body: Record<string, unknown> }, signal?: AbortSignal) {
    const key = requireKey(this.profile.apiKey, "decision-model");
    const { header, prefix } = this.spec.auth;
    return postJson(req.url, req.body, {
      headers: { [header]: `${prefix ?? ""}${key}` },
      timeoutMs: this.profile.timeoutMs,
      signal,
      fetchImpl: this.opts.fetchImpl,
      apiKey: key,
    });
  }

  async judge(input: JudgeInput): Promise<JudgeResult> {
    const q = this.question;
    const req = this.buildRequest(decisionEvidence(input.officialCategory, input.proposedConnection));
    const requestSent = req.body;
    const res = await this.post(req, input.signal);
    const parseErr = (msg: string) => new JudgeParseError(msg, { requestSent, rawResponse: res.text, latencyMs: res.latencyMs });
    if (res.json === null) throw parseErr("Decision response is not JSON");

    const r = this.spec.response;
    const vars = { questionId: q.questionId };
    if (r.answer) {
      const answer = getPath(res.json, r.answer, vars) as { type?: unknown } | undefined;
      if (answer?.type === "refusal") throw parseErr(`Decision model refused question "${q.questionId}"`);
    }
    const rawChoice = getPath(res.json, r.choice, vars);
    const choice = typeof rawChoice === "string" ? rawChoice.trim().toLowerCase() : null;
    if (choice !== "yes" && choice !== "no") {
      throw parseErr(`Unexpected decision answer at "${r.choice}": ${JSON.stringify(rawChoice) ?? "missing"} (expected "yes" or "no")`);
    }

    let probabilities: Record<string, number> | null = null;
    const rawProbs = r.probabilities ? getPath(res.json, r.probabilities, vars) : undefined;
    if (r.probabilitiesFormat === "valueProbabilityArray" && Array.isArray(rawProbs)) {
      probabilities = {};
      for (const p of rawProbs) {
        const v = (p as { value?: unknown })?.value;
        const n = asNumber((p as { probability?: unknown })?.probability);
        if (typeof v === "string" && n !== undefined) probabilities[v] = n;
      }
    } else if (rawProbs && typeof rawProbs === "object" && !Array.isArray(rawProbs)) {
      probabilities = {};
      for (const [k, v] of Object.entries(rawProbs)) {
        const n = asNumber(v);
        if (n !== undefined) probabilities[k] = n;
      }
    }

    const inputTokens = r.inputTokens ? asNumber(getPath(res.json, r.inputTokens, vars)) : undefined;
    const outputTokens = r.outputTokens ? asNumber(getPath(res.json, r.outputTokens, vars)) : undefined;
    const model = r.model ? getPath(res.json, r.model, vars) : undefined;
    return {
      verdict: choice,
      rationale: null,
      confidence: (r.confidence ? asNumber(getPath(res.json, r.confidence, vars)) : undefined) ?? null,
      probabilities: probabilities && Object.keys(probabilities).length ? probabilities : null,
      modelVersion: typeof model === "string" ? model : null,
      requestSent,
      rawResponse: res.text,
      raw: res.json,
      usage: inputTokens !== undefined || outputTokens !== undefined ? { inputTokens, outputTokens } : undefined,
      latencyMs: res.latencyMs,
    };
  }

  /** Connection test (5.2): a one-question request through the same spec. */
  async testConnection(signal?: AbortSignal): Promise<{ text: string; latencyMs: number }> {
    const q: DecisionQuestion = {
      questionId: "greeting",
      type: "choice",
      instructions: "The text is a greeting",
      criteria: { yes: "The text is a greeting.", no: "The text is not a greeting." },
    };
    const res = await this.post(this.buildRequest("Hello there", q), signal);
    if (res.json === null) throw new ProviderError("unknown", `Decision response is not JSON: ${res.text.slice(0, 200)}`);
    return { text: res.text, latencyMs: res.latencyMs };
  }
}
