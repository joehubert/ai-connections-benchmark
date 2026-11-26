// TypeSafe Jev judge adapter (sections 7.3, 8.5). Kept self-contained so it can be fixed in isolation.
// Jev is not a chat model: it takes a plain-text `state` plus typed questions and returns structured answers.
import { JudgeParseError, ProviderError } from "@/engine/ports";
import type { JudgeAdapter, JudgeInput, JudgeResult } from "@/engine/ports";
import { jevState, sha256 } from "@/engine/prompts";
import { JevQuestionFileSchema, JevResponseSchema } from "@/engine/schemas";
import type { ResolvedModelProfile } from "@/engine/types";
import { mergeParams, postJson, requireKey, trimSlash } from "./http";
import type { AdapterOptions } from "./http";

export const JEV_DEFAULT_MODEL = "jev-latest";
export const JEV_DEFAULT_BASE_URL = "https://api.typesafe.ai";

export interface JevQuestion {
  questionId: string;
  type: string;
  instructions: string;
  criteria: Record<string, string>;
}

export class TypeSafeJudge implements JudgeAdapter {
  readonly promptFile = "judge_jev.json";
  readonly promptSha256: string;
  private readonly question: JevQuestion;

  constructor(
    private readonly profile: ResolvedModelProfile,
    questionFileText: string,
    private readonly opts: AdapterOptions = {},
  ) {
    this.promptSha256 = sha256(questionFileText);
    this.question = JevQuestionFileSchema.parse(JSON.parse(questionFileText));
  }

  private get url(): string {
    return `${trimSlash(this.profile.baseUrl || JEV_DEFAULT_BASE_URL)}/v1/systemone`;
  }

  buildBody(state: string, questions: Record<string, unknown>): Record<string, unknown> {
    return mergeParams({ model: this.profile.model || JEV_DEFAULT_MODEL, state, questions }, this.profile.extraParams);
  }

  private async post(body: Record<string, unknown>, signal?: AbortSignal) {
    const key = requireKey(this.profile.apiKey, "TypeSafe");
    return postJson(this.url, body, {
      headers: { Authorization: `Bearer ${key}` },
      timeoutMs: this.profile.timeoutMs,
      signal,
      fetchImpl: this.opts.fetchImpl,
      apiKey: key,
    });
  }

  async judge(input: JudgeInput): Promise<JudgeResult> {
    const q = this.question;
    const requestSent = this.buildBody(jevState(input.officialCategory, input.proposedConnection), {
      [q.questionId]: { type: q.type, instructions: q.instructions, criteria: q.criteria },
    });
    const res = await this.post(requestSent, input.signal);
    const parseErr = (msg: string) => new JudgeParseError(msg, { requestSent, rawResponse: res.text, latencyMs: res.latencyMs });
    if (res.json === null) throw parseErr("Jev response is not JSON");

    // The schema expects the answer under "verdict"; remap if the question id was edited.
    const body = res.json as { answers?: Record<string, unknown> };
    const normalised = q.questionId === "verdict" ? body : { ...body, answers: { verdict: body.answers?.[q.questionId] } };
    const parsed = JevResponseSchema.safeParse(normalised);
    if (!parsed.success) {
      throw parseErr(`Unexpected Jev answer: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    }
    const a = parsed.data.answers.verdict;
    return {
      verdict: a.choice,
      rationale: null,
      confidence: a.confidence ?? null,
      probabilities: a.probabilities ?? null,
      modelVersion: parsed.data.model ?? null,
      requestSent,
      rawResponse: res.text,
      raw: res.json,
      usage: parsed.data.usage
        ? { inputTokens: parsed.data.usage.input_tokens, outputTokens: parsed.data.usage.output_tokens }
        : undefined,
      latencyMs: res.latencyMs,
    };
  }

  /** Connection test (5.2): a one-question request. */
  async testConnection(signal?: AbortSignal): Promise<{ text: string; latencyMs: number }> {
    const body = this.buildBody("Hello there", {
      greeting: {
        type: "choice",
        instructions: "The text is a greeting",
        criteria: { yes: "The text is a greeting.", no: "The text is not a greeting." },
      },
    });
    const res = await this.post(body, signal);
    if (res.json === null) throw new ProviderError("unknown", `Jev response is not JSON: ${res.text.slice(0, 200)}`);
    return { text: res.text, latencyMs: res.latencyMs };
  }
}
