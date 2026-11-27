"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, colorClass, ErrorBox } from "@/components/ui";
import { COLORS, editorBody, forForm, PuzzleEditor, type EditorState, type PuzzleDraft } from "@/components/PuzzleEditor";

type Puzzle = PuzzleDraft;

export default function PuzzleDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [p, setP] = useState<Puzzle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditorState | null>(null); // non-null while editing
  const [warnings, setWarnings] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<Puzzle>(`/api/puzzles/${encodeURIComponent(id)}`).then(setP, (e) => setError(e.message));
  }, [id]);

  function startEdit() {
    if (!p) return;
    setError(null);
    setWarnings([]);
    setEdit({ draft: forForm(p), jsonText: null });
  }

  async function save() {
    if (!edit) return;
    let body: unknown;
    try {
      body = editorBody(edit);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const r = await api<{ puzzle: Puzzle; warnings: string[] }>(`/api/puzzles/${encodeURIComponent(id)}`, { method: "PUT", json: body });
      setP(r.puzzle);
      setWarnings(r.warnings);
      setEdit(null);
      if (r.puzzle.id !== id) router.replace(`/puzzles/${encodeURIComponent(r.puzzle.id)}`);
    } catch (e) {
      const errors = (e as Error & { data?: { error?: { details?: { errors?: string[] } } } }).data?.error?.details?.errors;
      setError(errors?.length ? errors.join(" ") : (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm("Delete this puzzle?")) return;
    try {
      await api(`/api/puzzles/${encodeURIComponent(id)}`, { method: "DELETE" });
      router.push("/puzzles");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <Link href="/puzzles" className="text-sm text-blue-700 hover:underline">← Puzzles</Link>
      <ErrorBox error={error} />
      {p && (
        <>
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold">{p.name ?? p.id}</h1>
              <div className="text-sm text-gray-600">
                <span className="font-mono">{p.id}</span>
                {p.source && <> · {p.source}</>}
              </div>
            </div>
            <div className="flex gap-2">
              <Link className="btn btn-primary" href={`/games/new?puzzleId=${encodeURIComponent(p.id)}`}>Play this puzzle</Link>
              {!edit && <button className="btn" onClick={startEdit}>Edit</button>}
              <button className="btn btn-danger" onClick={remove}>Delete</button>
            </div>
          </div>
          {warnings.map((w, i) => (
            <div key={i} className="text-sm text-yellow-800">⚠ {w}</div>
          ))}
          {edit ? (
            <div className="card space-y-3">
              <PuzzleEditor state={edit} onChange={setEdit} onError={setError} />
              <div className="flex gap-2">
                <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
                <button className="btn" onClick={() => { setEdit(null); setError(null); }} disabled={saving}>Cancel</button>
              </div>
              <p className="text-xs text-gray-600">Games already played keep the version of the puzzle they used. Changing the ID re-points them to the new ID.</p>
            </div>
          ) : (
          <div className="space-y-2">
            {p.groups.map((g) => (
              <div key={g.category} className={`rounded-lg px-4 py-3 text-center ${colorClass(g.level === null ? null : COLORS[g.level])}`}>
                <div className="font-bold uppercase">{g.category}</div>
                <div className="text-sm">{g.words.join(", ")}</div>
              </div>
            ))}
          </div>
          )}
        </>
      )}
    </div>
  );
}
