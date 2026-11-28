import type { ChatAdapter, JudgeAdapter } from "@/engine/ports";
import type { ResolvedModelProfile } from "@/engine/types";
import { AnthropicChatAdapter } from "./anthropic";
import { ChatJudge } from "./chat-judge";
import { GoogleChatAdapter } from "./google";
import type { AdapterOptions } from "./http";
import { createMockAdapter } from "./mock";
import { OpenAIChatAdapter } from "./openai";
import { readPromptFile } from "./prompt-files";
import { DecisionJudge } from "./decision/judge";
import { PROVIDER_META } from "@/engine/providers";

export { ChatJudge, DecisionJudge };

export function createAdapter(profile: ResolvedModelProfile, opts: AdapterOptions = {}): ChatAdapter {
  switch (profile.provider) {
    case "openai":
    case "openai_compatible":
      return new OpenAIChatAdapter(profile, opts);
    case "anthropic":
      return new AnthropicChatAdapter(profile, opts);
    case "google":
      return new GoogleChatAdapter(profile, opts);
    case "mock":
      return createMockAdapter(profile);
    case "typesafe":
    case "google_decision":
    case "openai_decision":
    case "decision_custom":
      throw new Error(`${profile.provider} (decision model) profiles are judge-only and have no chat adapter`);
  }
}

export interface JudgeAdapterOptions extends AdapterOptions {
  /** Override prompts/judge_system.md (tests). */
  judgeSystemPrompt?: string;
  /** Override prompts/judge_decision.json text (tests). */
  decisionQuestionText?: string;
}

export function createJudgeAdapter(profile: ResolvedModelProfile, opts: JudgeAdapterOptions = {}): JudgeAdapter {
  if (PROVIDER_META[profile.provider].judgeOnly) {
    return new DecisionJudge(profile, opts.decisionQuestionText ?? readPromptFile("judge_decision.json"), opts);
  }
  return new ChatJudge(createAdapter(profile, opts), opts.judgeSystemPrompt ?? readPromptFile("judge_system.md"));
}
