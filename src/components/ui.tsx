"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

/** fetch JSON from the app API; throws Error with the API's message on failure. */
export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(path, {
    ...rest,
    headers: { "content-type": "application/json", ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(data?.error?.message ?? `HTTP ${res.status}`) as Error & { data?: unknown; status?: number };
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const COLOR_CLASSES: Record<string, string> = {
  yellow: "bg-yellow-300 text-yellow-950",
  green: "bg-green-400 text-green-950",
  blue: "bg-sky-400 text-sky-950",
  purple: "bg-purple-400 text-purple-950",
  none: "bg-gray-300 text-gray-900",
};

export function colorClass(color: string | null | undefined): string {
  return COLOR_CLASSES[color ?? "none"] ?? COLOR_CLASSES.none;
}

const STATUS_CLASSES: Record<string, string> = {
  pending: "bg-gray-100 text-gray-700",
  running: "bg-blue-100 text-blue-800 animate-pulse",
  won: "bg-green-100 text-green-800",
  lost: "bg-orange-100 text-orange-800",
  error: "bg-red-100 text-red-800",
  cancelled: "bg-gray-200 text-gray-700",
  interrupted: "bg-yellow-100 text-yellow-800",
};

export function Badge({ children, className }: { children: React.ReactNode; className: string }) {
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${className}`}>{children}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge className={STATUS_CLASSES[status] ?? STATUS_CLASSES.pending}>{status}</Badge>;
}

export function ErrorBox({ error }: { error: string | null | undefined }) {
  if (!error) return null;
  return <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>;
}

export function fmtDate(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString() : "—";
}

export function fmtDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

interface GameListItem {
  id: string;
  status: string;
  puzzleName: string;
  playerName: string;
  judgeName: string;
  summary: { groupsSolved: number; mistakesMade: number; connectionsCorrect: number; connectionsJudged: number } | null;
  startedAt: string | null;
  createdAt: string;
}

export function GamesTable({ limit, showFilters }: { limit: number; showFilters?: boolean }) {
  const [status, setStatus] = useState("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ games: GameListItem[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    const q = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (status) q.set("status", status);
    api<{ games: GameListItem[]; total: number }>(`/api/games?${q}`).then(setData, (e) => setError(e.message));
  }, [limit, offset, status]);

  async function remove(g: GameListItem) {
    if (!confirm(`Delete this game (${g.puzzleName}, ${g.playerName})? This also deletes its log and cannot be undone.`)) return;
    try {
      await api(`/api/games/${g.id}`, { method: "DELETE" });
      setError(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 3000); // keep running games' status fresh
    return () => clearInterval(t);
  }, [load]);

  return (
    <div className="space-y-3">
      {showFilters && (
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor="status-filter">Status</label>
          <select
            id="status-filter"
            className="input w-40"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All</option>
            {["running", "won", "lost", "error", "cancelled", "interrupted"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
      )}
      <ErrorBox error={error} />
      <table className="data">
        <thead>
          <tr>
            <th>Status</th>
            <th>Puzzle</th>
            <th>Player</th>
            <th>Judge</th>
            <th>Groups solved</th>
            <th>Mistakes</th>
            <th>Connections correct</th>
            <th>Started</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {data?.games.map((g) => (
            <tr key={g.id} className="hover:bg-gray-50">
              <td>
                <Link href={`/games/${g.id}`}>
                  <StatusBadge status={g.status} />
                </Link>
              </td>
              <td>
                <Link href={`/games/${g.id}`} className="text-blue-700 hover:underline">
                  {g.puzzleName}
                </Link>
              </td>
              <td>{g.playerName}</td>
              <td>{g.judgeName}</td>
              <td>{g.summary ? `${g.summary.groupsSolved} / 4` : "—"}</td>
              <td>{g.summary?.mistakesMade ?? "—"}</td>
              <td>{g.summary ? `${g.summary.connectionsCorrect} / ${g.summary.groupsSolved}` : "—"}</td>
              <td className="whitespace-nowrap text-gray-600">{fmtDate(g.startedAt ?? g.createdAt)}</td>
              <td>
                {g.status !== "running" && (
                  <button className="text-sm text-red-700 hover:underline" onClick={() => remove(g)}>
                    Delete
                  </button>
                )}
              </td>
            </tr>
          ))}
          {data && data.games.length === 0 && (
            <tr>
              <td colSpan={9} className="py-6 text-center text-gray-500">
                No games yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {showFilters && data && data.total > limit && (
        <div className="flex items-center gap-3 text-sm">
          <button className="btn" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
            ← Newer
          </button>
          <span>
            {offset + 1}–{Math.min(offset + limit, data.total)} of {data.total}
          </span>
          <button className="btn" disabled={offset + limit >= data.total} onClick={() => setOffset(offset + limit)}>
            Older →
          </button>
        </div>
      )}
    </div>
  );
}
