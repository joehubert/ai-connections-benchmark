"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ErrorBox, fmtDate } from "@/components/ui";
import { blankPuzzle, editorBody, PuzzleEditor, type EditorState } from "@/components/PuzzleEditor";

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

export default function PuzzlesPage() {
  const [puzzles, setPuzzles] = useState<PuzzleRow[]>([]);
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<EditorState>({ draft: blankPuzzle(), jsonText: null });
  const [results, setResults] = useState<Result[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ puzzles: PuzzleRow[] }>("/api/puzzles").then((d) => setPuzzles(d.puzzles), (e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function submit(save: boolean) {
    setError(null);
    setMessage(null);
    let body: unknown;
    try {
      body = editorBody(edit);
    } catch (e) {
      setResults(null);
      setError((e as Error).message);
      return;
    }
    try {
      const r = await api<{ results: Result[]; created?: number }>(save ? "/api/puzzles" : "/api/puzzles/validate", { method: "POST", json: body });
      setResults(r.results);
      if (save) {
        setMessage(`Saved ${r.created} of ${r.results.length} puzzle(s).`);
        if (r.created === r.results.length) setEdit({ draft: blankPuzzle(), jsonText: null });
        load();
      }
    } catch (e) {
      const data = (e as Error & { data?: { results?: Result[] } }).data;
      if (data?.results) setResults(data.results);
      else setError((e as Error).message);
    }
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
          <PuzzleEditor state={edit} onChange={(e) => { setEdit(e); setResults(null); }} onError={setError} multi />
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
