"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, colorClass, ErrorBox } from "@/components/ui";

interface Puzzle {
  id: string;
  name: string | null;
  source: string | null;
  groups: { category: string; level: number | null; words: string[] }[];
}
const COLORS = ["yellow", "green", "blue", "purple"];

export default function PuzzleDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [p, setP] = useState<Puzzle | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Puzzle>(`/api/puzzles/${encodeURIComponent(id)}`).then(setP, (e) => setError(e.message));
  }, [id]);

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
              <button className="btn btn-danger" onClick={remove}>Delete</button>
            </div>
          </div>
          <div className="space-y-2">
            {p.groups.map((g) => (
              <div key={g.category} className={`rounded-lg px-4 py-3 text-center ${colorClass(g.level === null ? null : COLORS[g.level])}`}>
                <div className="font-bold uppercase">{g.category}</div>
                <div className="text-sm">{g.words.join(", ")}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
