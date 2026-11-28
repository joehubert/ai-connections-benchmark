import Link from "next/link";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CopyButton } from "./CopyButton";

export const dynamic = "force-dynamic";
export const metadata = { title: "Puzzle JSON prompt · Connections Eval" };

export default function ImportPromptPage() {
  const prompt = readFileSync(path.join(process.cwd(), "prompts", "puzzle_converter.md"), "utf8");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Build puzzle JSON with a chatbot</h1>
        <Link className="btn" href="/puzzles">← Back to puzzles</Link>
      </div>

      <div className="card space-y-2">
        <h2 className="font-semibold">How to use this prompt</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>Get a text description of the puzzle, such as the written answers from an NYT Connections write-up: four groups, each with its category and four words.</li>
          <li>Click <b>Copy prompt</b> below and paste it into any chatbot (Claude, ChatGPT, Gemini…).</li>
          <li>At the very bottom of what you pasted, replace the line <code className="font-mono">&lt;paste text here&gt;</code> with your puzzle text, then send it.</li>
          <li>The chatbot replies with only JSON. If the text doesn&apos;t have 4 groups of 4 unique words, it replies with one line starting with <code className="font-mono">ERROR:</code>; fix the text and try again.</li>
          <li>Read the JSON and check every word against your source. The validator can&apos;t tell whether a word was copied wrong.</li>
          <li>
            Go to <Link className="text-blue-700 hover:underline" href="/puzzles">Puzzles</Link>, click <b>Add puzzle</b>, switch to <b>JSON</b>, and paste the reply. Click <b>Validate</b>, then <b>Save</b>.
          </li>
        </ol>
        <p className="text-sm text-gray-600">To add several puzzles at once, put them all in the text and ask the chatbot for a JSON array.</p>
      </div>

      <div className="card space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Prompt</h2>
          <CopyButton text={prompt} />
        </div>
        <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap rounded border border-gray-200 bg-gray-50 p-3 font-mono text-xs">{prompt}</pre>
      </div>
    </div>
  );
}
