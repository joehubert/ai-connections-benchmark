import { readFileSync } from "node:fs";
import path from "node:path";

export const PROMPTS_DIR = path.join(process.cwd(), "prompts");

/** Read a prompt file from prompts/ fresh each time, so edits apply to the next game. */
export function readPromptFile(name: "player_guide.md" | "judge_system.md" | "judge_decision.json"): string {
  return readFileSync(path.join(PROMPTS_DIR, name), "utf8");
}
