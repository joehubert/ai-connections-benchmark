"use client";

import { isJudgeOnly } from "@/engine/providers";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ErrorBox } from "@/components/ui";

interface Profile {
  id: string;
  name: string;
  provider: string;
  model: string;
}
interface PuzzleRow {
  id: string;
  name: string | null;
}
interface Defaults {
  maxMistakes: number;
  maxInvalidRetries: number;
  conversationMode: "history" | "stateless";
}

export default function NewGameForm({ defaults, fromGameId, initialPuzzleId }: { defaults: Defaults; fromGameId: string | null; initialPuzzleId: string | null }) {
  const router = useRouter();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [puzzles, setPuzzles] = useState<PuzzleRow[]>([]);
  const [puzzleMode, setPuzzleMode] = useState<"stored" | "inline">("stored");
  const [puzzleId, setPuzzleId] = useState(initialPuzzleId ?? "");
  const [inline, setInline] = useState("");
  const [playerId, setPlayerId] = useState("");
  const [judgeId, setJudgeId] = useState("");
  const [maxMistakes, setMaxMistakes] = useState(String(defaults.maxMistakes));
  const [maxRetries, setMaxRetries] = useState(String(defaults.maxInvalidRetries));
  const [mode, setMode] = useState<string>(defaults.conversationMode);
  const [seed, setSeed] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [m, p] = await Promise.all([
          api<{ models: Profile[] }>("/api/models"),
          api<{ puzzles: PuzzleRow[] }>("/api/puzzles"),
        ]);
        setProfiles(m.models);
        setPuzzles(p.puzzles);
        const solver = m.models.find((x) => x.name === "Mock solver") ?? m.models.find((x) => !isJudgeOnly(x.provider));
        const judge = m.models.find((x) => x.name === "Mock judge") ?? m.models[0];
        let pid = initialPuzzleId ?? p.puzzles[0]?.id ?? "";
        let player = solver?.id ?? "";
        let judgeSel = judge?.id ?? "";
        if (fromGameId) {
          // "Run again": prefill with the same settings and seed.
          const g = await api<{ config: { puzzleId: string; playerProfileId: string; judgeProfileId: string; maxMistakes: number; maxInvalidRetries: number; conversationMode: string; seed: number } }>(
            `/api/games/${fromGameId}`,
          );
          const c = g.config;
          pid = c.puzzleId;
          if (m.models.some((x) => x.id === c.playerProfileId)) player = c.playerProfileId;
          else setNote("The original player profile was deleted; pick another.");
          if (m.models.some((x) => x.id === c.judgeProfileId)) judgeSel = c.judgeProfileId;
          else setNote("The original judge profile was deleted; pick another.");
          setMaxMistakes(String(c.maxMistakes));
          setMaxRetries(String(c.maxInvalidRetries));
          setMode(c.conversationMode);
          setSeed(String(c.seed));
        }
        setPuzzleId(pid);
        setPlayerId(player);
        setJudgeId(judgeSel);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [fromGameId, initialPuzzleId]);

  async function start() {
    setError(null);
    setDetails([]);
    const body: Record<string, unknown> = {
      playerProfileId: playerId,
      judgeProfileId: judgeId,
      maxMistakes: Number(maxMistakes),
      maxInvalidRetries: Number(maxRetries),
      conversationMode: mode,
    };
    if (seed.trim()) body.seed = Number(seed);
    if (puzzleMode === "stored") body.puzzleId = puzzleId;
    else {
      try {
        body.puzzle = JSON.parse(inline);
      } catch (e) {
        setError(`Inline puzzle is not valid JSON: ${(e as Error).message}`);
        return;
      }
    }
    setBusy(true);
    try {
      const r = await api<{ gameId: string }>("/api/games", { method: "POST", json: body });
      router.push(`/games/${r.gameId}`);
    } catch (e) {
      const d = (e as Error & { data?: { error?: { details?: { errors?: string[] } } } }).data;
      setError((e as Error).message);
      setDetails(d?.error?.details?.errors ?? []);
      setBusy(false);
    }
  }

  const players = profiles.filter((p) => !isJudgeOnly(p.provider));
  const label = (p: Profile) => `${p.name} (${p.provider}: ${p.model})`;

  return (
    <div className="card max-w-2xl space-y-4">
      {note && <div className="text-sm text-yellow-800">{note}</div>}
      <div>
        <span className="label">Puzzle</span>
        <div className="mb-2 flex gap-4 text-sm">
          <label className="flex items-center gap-1">
            <input type="radio" checked={puzzleMode === "stored"} onChange={() => setPuzzleMode("stored")} /> Stored puzzle
          </label>
          <label className="flex items-center gap-1">
            <input type="radio" checked={puzzleMode === "inline"} onChange={() => setPuzzleMode("inline")} /> Paste inline JSON
          </label>
        </div>
        {puzzleMode === "stored" ? (
          <select className="input" value={puzzleId} onChange={(e) => setPuzzleId(e.target.value)} aria-label="Puzzle">
            {puzzles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name ?? p.id} ({p.id})
              </option>
            ))}
          </select>
        ) : (
          <textarea className="input font-mono" rows={10} value={inline} onChange={(e) => setInline(e.target.value)} placeholder='{"groups": [...]}' aria-label="Inline puzzle JSON" />
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div>
          <label className="label" htmlFor="g-player">Player (chat models only)</label>
          <select id="g-player" className="input" value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
            {players.map((p) => (
              <option key={p.id} value={p.id}>{label(p)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="g-judge">Judge (any, including decision models)</label>
          <select id="g-judge" className="input" value={judgeId} onChange={(e) => setJudgeId(e.target.value)}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>{label(p)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="g-max">Max mistakes</label>
          <input id="g-max" className="input" inputMode="numeric" value={maxMistakes} onChange={(e) => setMaxMistakes(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="g-retries">Max invalid retries per turn</label>
          <input id="g-retries" className="input" inputMode="numeric" value={maxRetries} onChange={(e) => setMaxRetries(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="g-mode">Conversation mode</label>
          <select id="g-mode" className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="history">history (one ongoing conversation)</option>
            <option value="stateless">stateless (experimental: state only)</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="g-seed">Seed (optional, 32-bit unsigned)</label>
          <input id="g-seed" className="input" inputMode="numeric" placeholder="random" value={seed} onChange={(e) => setSeed(e.target.value)} />
        </div>
      </div>
      <ErrorBox error={error} />
      {details.length > 0 && (
        <ul className="list-inside list-disc text-sm text-red-800">
          {details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
      <button className="btn btn-primary" onClick={start} disabled={busy || !playerId || !judgeId}>
        {busy ? "Starting…" : "Start game"}
      </button>
    </div>
  );
}
