import type { ChatAdapter, JudgeAdapter } from "@/engine/ports";
import type { ResolvedModelProfile } from "@/engine/types";
import { AnthropicChatAdapter } from "./anthropic";
import { ChatJudge } from "./chat-judge";
import { GoogleChatAdapter } from "./google";
import type { AdapterOptions } from "./http";
import { createMockAdapter } from "./mock";
import { OpenAIChatAdapter } from "./openai";
import { readPromptFile } from "./prompt-files";
import { TypeSafeJudge } from "./typesafe";

export { ChatJudge, TypeSafeJudge };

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
      throw new Error("typesafe (Jev) profiles are judge-only and have no chat adapter");
  }
}

export interface JudgeAdapterOptions extends AdapterOptions {
  /** Override prompts/judge_system.md (tests). */
  judgeSystemPrompt?: string;
  /** Override prompts/judge_jev.json text (tests). */
  jevQuestionText?: string;
}

export function createJudgeAdapter(profile: ResolvedModelProfile, opts: JudgeAdapterOptions = {}): JudgeAdapter {
  if (profile.provider === "typesafe") {
    return new TypeSafeJudge(profile, opts.jevQuestionText ?? readPromptFile("judge_jev.json"), opts);
  }
  return new ChatJudge(createAdapter(profile, opts), opts.judgeSystemPrompt ?? readPromptFile("judge_system.md"));
}
