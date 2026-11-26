// ChatJudge (section 8.4): wraps any ChatAdapter and implements the 7.2 judge prompt.
import { extractJson } from "@/engine/parse";
import { JudgeParseError } from "@/engine/ports";
import type { ChatAdapter, JudgeAdapter, JudgeInput, JudgeResult } from "@/engine/ports";
import { chatJudgeUserMessage, sha256 } from "@/engine/prompts";
import { ChatJudgeReplySchema } from "@/engine/schemas";

export class ChatJudge implements JudgeAdapter {
  readonly promptFile = "judge_system.md";
  readonly promptSha256: string;

  constructor(
    private readonly chat: ChatAdapter,
    private readonly systemPrompt: string,
  ) {
    this.promptSha256 = sha256(systemPrompt);
  }

  async judge(input: JudgeInput): Promise<JudgeResult> {
    // Only the official category and the player's connection are sent (6.7).
    const userMessage = chatJudgeUserMessage(input.officialCategory, input.proposedConnection);
    const requestSent = {
      systemPromptFile: this.promptFile,
      systemPromptSha256: this.promptSha256,
      messages: [{ role: "user" as const, content: userMessage }],
    };
    const resp = await this.chat.complete({
      system: this.systemPrompt,
      messages: [{ role: "user", content: userMessage }],
      signal: input.signal,
    });
    const extracted = extractJson(resp.text);
    const parsed = extracted.ok ? ChatJudgeReplySchema.safeParse(extracted.value) : null;
    if (!parsed?.success) {
      throw new JudgeParseError(
        extracted.ok
          ? `Judge reply did not match {"verdict": "yes"|"no", "rationale": string}: ${parsed?.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`
          : "Judge reply is not valid JSON",
        { requestSent, rawResponse: resp.text, latencyMs: resp.latencyMs, usage: resp.usage },
      );
    }
    return {
      verdict: parsed.data.verdict,
      rationale: parsed.data.rationale,
      confidence: null,
      probabilities: null,
      modelVersion: null,
      requestSent,
      rawResponse: resp.text,
      raw: resp.raw,
      usage: resp.usage,
      latencyMs: resp.latencyMs,
    };
  }
}
