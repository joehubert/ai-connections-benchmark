"use client";

import Link from "next/link";
import { useState } from "react";
import { colorClass } from "@/components/ui";

export interface PuzzleDraft {
  id: string;
  name: string | null;
  source: string | null;
  groups: { category: string; level: number | null; words: string[] }[];
}

export const COLORS = ["yellow", "green", "blue", "purple"];

/** Exactly four groups of four word slots, ordered yellow→purple (unleveled groups keep their order, after leveled ones). */
export function forForm(p: Partial<PuzzleDraft>): PuzzleDraft {
  const sorted = (p.groups ?? [])
    .map((g, i) => ({ g, i }))
    .sort((a, b) => (a.g.level ?? 99) - (b.g.level ?? 99) || a.i - b.i)
    .map(({ g }) => g);
  const groups = Array.from({ length: 4 }, (_, i) => {
    const g = sorted[i];
    return { category: g?.category ?? "", level: i, words: Array.from({ length: 4 }, (_, w) => g?.words?.[w] ?? "") };
  });
  return { id: p.id ?? "", name: p.name ?? "", source: p.source ?? "", groups };
}

export const blankPuzzle = (): PuzzleDraft => forForm({});

/** Editor state: the form draft, plus raw JSON text while in JSON mode (null = form mode). */
export interface EditorState {
  draft: PuzzleDraft;
  jsonText: string | null;
}

/** The request body for the current state (parsed JSON in JSON mode, else the form draft). Throws on bad JSON. */
export function editorBody(s: EditorState): unknown {
  if (s.jsonText === null) return { ...s.draft, id: s.draft.id.trim() || undefined };
  try {
    return JSON.parse(s.jsonText);
  } catch (e) {
    throw new Error(`Not valid JSON: ${(e as Error).message}`);
  }
}

/**
 * Form/JSON editor for a puzzle, shared by "add" and "edit". `multi` lets JSON mode hold an
 * array of puzzles (add only); the form always edits a single puzzle.
 */
export function PuzzleEditor({
  state,
  onChange,
  onError,
  multi = false,
}: {
  state: EditorState;
  onChange: (s: EditorState) => void;
  onError: (msg: string | null) => void;
  multi?: boolean;
}) {
  const { draft, jsonText } = state;
  const [file, setFile] = useState(0); // bump to reset the file input

  function toJson() {
    const body = { ...draft, id: draft.id.trim() || undefined };
    onChange({ draft, jsonText: JSON.stringify(body, null, 2) });
    onError(null);
  }

  function toForm() {
    if (jsonText === null) return;
    try {
      let d = JSON.parse(jsonText);
      if (Array.isArray(d)) {
        if (d.length !== 1) throw new Error("the form edits one puzzle at a time; this JSON has " + d.length);
        d = d[0];
      }
      if (!d || typeof d !== "object" || !Array.isArray(d.groups)) throw new Error("expected an object with a groups array");
      onChange({ draft: forForm(d), jsonText: null });
      onError(null);
    } catch (e) {
      onError(`Can't switch to the form: ${(e as Error).message}`);
    }
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    onChange({ draft, jsonText: await f.text() });
    setFile((n) => n + 1);
  }

  const set = (patch: Partial<PuzzleDraft>) => onChange({ draft: { ...draft, ...patch }, jsonText });
  const patchGroup = (gi: number, patch: Partial<PuzzleDraft["groups"][number]>) =>
    set({ groups: draft.groups.map((g, i) => (i === gi ? { ...g, ...patch } : g)) });

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm">
        <button className={`btn ${jsonText === null ? "btn-primary" : ""}`} onClick={toForm}>Form</button>
        <button className={`btn ${jsonText !== null ? "btn-primary" : ""}`} onClick={toJson} disabled={jsonText !== null}>JSON</button>
        {multi && jsonText !== null && (
          <input key={file} type="file" accept=".json,application/json" onChange={(e) => onFile(e.target.files?.[0])} className="ml-2 text-sm" />
        )}
      </div>
      {jsonText !== null ? (
        <>
          {multi && (
            <p className="text-sm text-gray-600">
              One puzzle or an array of puzzles. Levels 0–3 map to yellow, green, blue, purple.{" "}
              Have a text description of a puzzle instead?{" "}
              <Link className="text-blue-700 hover:underline" href="/puzzles/import-prompt" target="_blank">
                Get a prompt that has a chatbot build the JSON
              </Link>
              .
            </p>
          )}
          <textarea
            className="input font-mono"
            rows={multi ? 16 : 22}
            value={jsonText}
            onChange={(e) => onChange({ draft, jsonText: e.target.value })}
            spellCheck={false}
          />
        </>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <label className="text-sm">
              ID
              <input className="input font-mono" placeholder="auto-generated if empty" value={draft.id} onChange={(e) => set({ id: e.target.value })} />
            </label>
            <label className="text-sm">
              Name
              <input className="input" value={draft.name ?? ""} onChange={(e) => set({ name: e.target.value })} />
            </label>
            <label className="text-sm">
              Source
              <input className="input" value={draft.source ?? ""} onChange={(e) => set({ source: e.target.value })} />
            </label>
          </div>
          {draft.groups.map((g, gi) => (
            <div key={gi} className={`space-y-2 rounded-lg p-3 ${colorClass(COLORS[gi])}`}>
              <label className="block text-xs font-semibold uppercase tracking-wide">
                {COLORS[gi]} — what connects these four words
                <input className="input mt-1 py-2.5 text-base font-bold normal-case" placeholder="e.g. Touch lightly" value={g.category} onChange={(e) => patchGroup(gi, { category: e.target.value })} />
              </label>
              <div className="grid grid-cols-4 gap-2">
                {g.words.map((w, wi) => (
                  <input
                    key={wi}
                    className="input"
                    placeholder={`Word ${wi + 1}`}
                    value={w}
                    onChange={(e) => patchGroup(gi, { words: g.words.map((x, i) => (i === wi ? e.target.value : x)) })}
                  />
                ))}
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
