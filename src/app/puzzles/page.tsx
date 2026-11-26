"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ErrorBox, fmtDate } from "@/components/ui";

interface PuzzleRow {
  id: string;
  name: string | null;
  source: string | null;
  created_at: string;
}
interface Result {
  index: number;
  ok: boolean;
  id: string | null;
  name: string | null;
  errors: string[];
  warnings: string[];
}

const TEMPLATE = JSON.stringify(
  {
    id: "my-puzzle-001",
    name: "My puzzle",
    source: "NYT 2026-11-26",
    groups: [
      { category: "Category 1", level: 0, words: ["A", "B", "C", "D"] },
      { category: "Category 2", level: 1, words: ["E", "F", "G", "H"] },
      { category: "Category 3", level: 2, words: ["I", "J", "K", "L"] },
      { category: "Category 4", level: 3, words: ["M", "N", "O", "P"] },
    ],
  },
  null,
  2,
);

export default function PuzzlesPage() {
  const [puzzles, setPuzzles] = useState<PuzzleRow[]>([]);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState(TEMPLATE);
  const [results, setResults] = useState<Result[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ puzzles: PuzzleRow[] }>("/api/puzzles").then((d) => setPuzzles(d.puzzles), (e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  function parsed(): unknown | undefined {
    try {
      return JSON.parse(text);
    } catch (e) {
      setResults(null);
      setError(`Not valid JSON: ${(e as Error).message}`);
      return undefined;
    }
  }

  async function submit(save: boolean) {
    setError(null);
    setMessage(null);
    const body = parsed();
    if (body === undefined) return;
    try {
      const r = await api<{ results: Result[]; created?: number }>(save ? "/api/puzzles" : "/api/puzzles/validate", { method: "POST", json: body });
      setResults(r.results);
      if (save) {
        setMessage(`Saved ${r.created} of ${r.results.length} puzzle(s).`);
        load();
      }
    } catch (e) {
      const data = (e as Error & { data?: { results?: Result[] } }).data;
      if (data?.results) setResults(data.results);
      else setError((e as Error).message);
    }
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    setText(await f.text());
    setResults(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Puzzles</h1>
        <button className="btn btn-primary" onClick={() => setAdding((a) => !a)}>
          {adding ? "Close" : "Add puzzle"}
        </button>
      </div>

      {adding && (
        <div className="card space-y-3">
          <p className="text-sm text-gray-600">
            Paste one puzzle or an array of puzzles as JSON, or load a <code>.json</code> file. Levels 0–3 map to yellow, green, blue, purple.
          </p>
          <input type="file" accept=".json,application/json" onChange={(e) => onFile(e.target.files?.[0])} className="text-sm" />
          <textarea className="input font-mono" rows={16} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
          <div className="flex gap-2">
            <button className="btn" onClick={() => submit(false)}>Validate</button>
            <button className="btn btn-primary" onClick={() => submit(true)}>Save</button>
          </div>
          <ErrorBox error={error} />
          {message && <div className="text-sm text-green-700">{message}</div>}
          {results && (
            <ul className="space-y-2 text-sm">
              {results.map((r) => (
                <li key={r.index} className={`rounded border px-3 py-2 ${r.ok ? "border-green-200 bg-green-50" : "border-red-200 bg-red-50"}`}>
                  <b>
                    Puzzle {r.index + 1}
                    {r.id ? ` (${r.id})` : ""}: {r.ok ? "OK" : "Invalid"}
                  </b>
                  {r.errors.map((m, i) => (
                    <div key={`e${i}`} className="text-red-800">✗ {m}</div>
                  ))}
                  {r.warnings.map((m, i) => (
                    <div key={`w${i}`} className="text-yellow-800">⚠ {m}</div>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="card">
        <table className="data">
          <thead>
            <tr>
              <th>Name</th>
              <th>ID</th>
              <th>Source</th>
              <th>Added</th>
            </tr>
          </thead>
          <tbody>
            {puzzles.map((p) => (
              <tr key={p.id}>
                <td>
                  <Link className="text-blue-700 hover:underline" href={`/puzzles/${encodeURIComponent(p.id)}`}>
                    {p.name ?? p.id}
                  </Link>
                </td>
                <td className="font-mono text-xs">{p.id}</td>
                <td>{p.source ?? "—"}</td>
                <td className="text-gray-600">{fmtDate(p.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
