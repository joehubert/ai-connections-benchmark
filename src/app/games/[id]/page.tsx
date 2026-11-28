"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, Badge, colorClass, ErrorBox, fmtDate, fmtDuration, StatusBadge } from "@/components/ui";
import type { Attempt, DebriefRecord, GameErrorInfo, GameSummary, Turn } from "@/engine/types";

interface View {
  id: string;
  status: string;
  finished: boolean;
  puzzle: { id: string; name: string | null; source: string | null };
  player: { name: string; provider: string; model: string };
  judge: { name: string; provider: string; model: string };
  seed: number;
  maxMistakes: number;
  config: { maxInvalidRetries: number; conversationMode: string };
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  board: { remainingTiles: string[]; solvedGroups: { category: string; color: string | null; words: string[] }[] };
  mistakesMade: number;
  turns: Turn[];
  summary: GameSummary;
  debrief: DebriefRecord | null;
  answers: { category: string; color: string | null; words: string[] }[] | null;
  error: GameErrorInfo | null;
  lastSeq: number;
}

const POLL_MS = 1500;

const RESULT_BADGE: Record<string, [string, string]> = {
  correct: ["correct", "bg-green-100 text-green-800"],
  one_away: ["one away", "bg-yellow-100 text-yellow-800"],
  incorrect: ["incorrect", "bg-red-100 text-red-800"],
  penalty: ["penalty", "bg-red-200 text-red-900"],
  invalid: ["invalid", "bg-gray-200 text-gray-700"],
  already_guessed: ["already guessed", "bg-gray-200 text-gray-700"],
  truncated: ["cut off (token limit)", "bg-orange-100 text-orange-800"],
};

function ResultBadge({ result }: { result: string }) {
  const [label, cls] = RESULT_BADGE[result] ?? [result, "bg-gray-100"];
  return <Badge className={cls}>{label}</Badge>;
}

function JudgeBadge({ turn }: { turn: Turn }) {
  const g = turn.guess;
  if (!g || g.result !== "correct") return null;
  if (!g.judge) return <Badge className="bg-blue-50 text-blue-700">judging…</Badge>;
  if (g.judge.status === "error") return <Badge className="bg-orange-100 text-orange-800">judge error</Badge>;
  return g.connectionCorrect ? (
    <Badge className="bg-emerald-100 text-emerald-800">connection accepted</Badge>
  ) : (
    <Badge className="bg-rose-100 text-rose-800">connection rejected</Badge>
  );
}

function AttemptDetails({ a }: { a: Attempt }) {
  return (
    <details className="rounded border border-gray-200 bg-gray-50 px-3 py-2 text-xs">
      <summary className="cursor-pointer select-none">
        Attempt {a.attempt}: {a.outcome ? <ResultBadge result={a.outcome} /> : a.rawResponse === null && !a.error ? <span className="text-blue-700">waiting for reply…</span> : <Badge className="bg-red-100 text-red-800">provider error</Badge>}
        <span className="ml-2 text-gray-500">
          {a.latencyMs !== null && `${a.latencyMs} ms`}
          {a.usage && ` · ${a.usage.inputTokens ?? "?"} in / ${a.usage.outputTokens ?? "?"} out tokens`}
          {` · ${a.messagesInRequest} message${a.messagesInRequest === 1 ? "" : "s"} in request`}
        </span>
      </summary>
      <div className="mt-2 space-y-2">
        {a.error && <div className="text-red-700">Error: {a.error}</div>}
        {a.warnings.map((w) => (
          <div key={w} className="text-yellow-800">Warning: {w}</div>
        ))}
        <div>
          <div className="font-semibold text-gray-600">Raw reply</div>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-white p-2">{a.rawResponse ?? "—"}</pre>
        </div>
        <details>
          <summary className="cursor-pointer text-gray-600">State sent</summary>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded bg-white p-2">{JSON.stringify(a.stateSent, null, 2)}</pre>
        </details>
      </div>
    </details>
  );
}

function TurnCard({ turn }: { turn: Turn }) {
  const g = turn.guess;
  const rejected = turn.attempts.filter((a) => a.outcome === "invalid" || a.outcome === "already_guessed" || a.outcome === "truncated").length;
  return (
    <div className="card space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">Turn {turn.turn}</span>
        {g && <ResultBadge result={g.result} />}
        {turn.penalty && <ResultBadge result="penalty" />}
        <JudgeBadge turn={turn} />
        {rejected > 0 && <span className="text-xs text-gray-500">{rejected} rejected repl{rejected === 1 ? "y" : "ies"}</span>}
        {turn.mistakesAfterTurn !== null && <span className="ml-auto text-xs text-gray-500">mistakes after turn: {turn.mistakesAfterTurn}</span>}
      </div>
      {g && (
        <div className="space-y-1 text-sm">
          <div className="flex flex-wrap gap-1">
            {g.words.map((w) => (
              <span key={w} className={`rounded px-2 py-0.5 font-semibold ${g.matchedGroup ? colorClass(g.matchedGroup.color) : "bg-gray-200"}`}>
                {w}
              </span>
            ))}
          </div>
          <div>
            <span className="text-gray-500">Connection:</span> <b>{g.connection}</b>
            {g.matchedGroup && <span className="text-gray-500"> (official: {g.matchedGroup.category})</span>}
          </div>
          <div className="text-xs text-gray-600">
            {Object.entries(g.word_links).map(([w, l]) => (
              <span key={w} className="mr-3">
                <b>{w}</b>: {l}
              </span>
            ))}
          </div>
          {g.judge && (
            <div className="text-xs text-gray-600">
              Judge: {g.judge.status === "ok" ? g.judge.verdict : `error (${g.judge.error?.kind}: ${g.judge.error?.message})`}
              {g.judge.rationale && <> — {g.judge.rationale}</>}
              {g.judge.confidence !== null && <> · confidence {g.judge.confidence}</>}
              {g.judge.modelVersion && <> · {g.judge.modelVersion}</>}
              {g.judge.attempts > 1 && <> · {g.judge.attempts} judge calls</>}
            </div>
          )}
          <div className="text-xs text-gray-600">
            Player confidence: {g.confidence ?? "—"}
            {g.reasoning && <> · Reasoning: {g.reasoning}</>}
          </div>
        </div>
      )}
      {turn.penalty && (
        <div className="text-sm text-red-800">
          Retries exhausted after {turn.penalty.lastOutcome === "invalid" ? "an invalid reply" : "repeating a guess"}. Counted as a mistake.
        </div>
      )}
      <div className="space-y-1">
        {turn.attempts.map((a) => (
          <AttemptDetails key={a.attempt} a={a} />
        ))}
      </div>
    </div>
  );
}

function SummaryGrid({ s }: { s: GameSummary }) {
  const items: [string, string | number][] = [
    ["Groups solved", `${s.groupsSolved} / 4`],
    ["Mistakes", s.mistakesMade],
    ["Scored guesses", s.scoredGuesses],
    ["One away", s.oneAwayGuesses],
    ["Incorrect", s.incorrectGuesses],
    ["Connections correct", `${s.connectionsCorrect} / ${s.connectionsJudged}`],
    ["Judge errors", s.judgeErrors],
    ["Invalid replies", s.invalidReplies],
    ["Already guessed", s.alreadyGuessedReplies],
    ["Cut off (token limit)", s.truncatedReplies ?? 0],
    ["Penalties", s.penalties],
    ["Player attempts", s.playerAttempts],
    ["Player tokens", `${s.playerTokens.input} / ${s.playerTokens.output}`],
    ["Judge tokens", `${s.judgeTokens.input} / ${s.judgeTokens.output}`],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k} className="rounded border border-gray-200 bg-white px-3 py-2">
          <div className="text-xs text-gray-500">{k}</div>
          <div className="font-semibold">{v}</div>
        </div>
      ))}
    </div>
  );
}

const DEBRIEF_FAILED: Record<string, string> = {
  invalid: "The player's debrief replies could not be used.",
  error: "The debrief request failed with a provider error.",
  cancelled: "The game was cancelled before the debrief finished.",
};

function HowSolvedCard({ s, debrief }: { s: GameSummary; debrief: DebriefRecord | null }) {
  const h = s.howSolved;
  return (
    <div className="space-y-2 rounded border border-gray-200 bg-white px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-gray-500">How it solved the puzzle (self-reported)</span>
        {h &&
          (h.usedWebSearch ? (
            <Badge className="bg-red-100 text-red-800">used web search</Badge>
          ) : (
            <Badge className="bg-emerald-100 text-emerald-800">no web search</Badge>
          ))}
      </div>
      {h ? (
        <div className="text-sm">{h.description}</div>
      ) : (
        <div className="text-sm text-gray-500">
          {debrief ? DEBRIEF_FAILED[debrief.status] ?? "No debrief." : "No debrief was recorded for this game."}
        </div>
      )}
      {debrief?.warnings.map((w) => (
        <div key={w} className="text-xs text-yellow-800">Warning: {w}</div>
      ))}
      {debrief && debrief.attempts.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer select-none text-gray-600">
            Debrief replies ({debrief.attempts.length})
          </summary>
          <div className="mt-2 space-y-2">
            {debrief.attempts.map((a) => (
              <div key={a.attempt}>
                <div className="font-semibold text-gray-600">Attempt {a.attempt}{a.error && <span className="ml-2 font-normal text-red-700">{a.error}</span>}</div>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-gray-50 p-2">{a.rawResponse ?? "—"}</pre>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

export default function GameView() {
  const { id } = useParams<{ id: string }>();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const lastSeq = useRef(0);

  const loadView = useCallback(async () => {
    const v = await api<View>(`/api/games/${id}`);
    lastSeq.current = v.lastSeq;
    setView(v);
    return v;
  }, [id]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const ev = await api<{ status: string; events: unknown[] }>(`/api/games/${id}/events?after=${lastSeq.current}`);
        let v: View | null = null;
        if (ev.events.length > 0 || !["running", "pending"].includes(ev.status)) v = await loadView();
        if (v?.finished || (!v && !["running", "pending"].includes(ev.status))) return; // stop polling
      } catch (e) {
        setError((e as Error).message);
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    loadView()
      .then((v) => {
        if (!v.finished && !stopped) timer = setTimeout(poll, POLL_MS);
      })
      .catch((e) => setError(e.message));
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id, loadView]);

  async function cancel() {
    setCancelling(true);
    try {
      await api(`/api/games/${id}/cancel`, { method: "POST" });
      await loadView();
    } catch (e) {
      setError((e as Error).message);
    }
    setCancelling(false);
  }

  if (!view) return <ErrorBox error={error} />;
  const v = view;
  const running = v.status === "running" || v.status === "pending";

  return (
    <div className="space-y-5">
      <div className="card space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={v.status} />
          <h1 className="text-xl font-bold">{v.puzzle.name ?? v.puzzle.id}</h1>
          <div className="ml-auto flex gap-2">
            <a className="btn" href={`/api/games/${v.id}/log?download=1`}>Download JSON log</a>
            {running && (
              <button className="btn btn-danger" onClick={cancel} disabled={cancelling}>
                {cancelling ? "Cancelling…" : "Cancel"}
              </button>
            )}
            <Link className="btn" href={`/games/new?from=${v.id}`}>Run again</Link>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm text-gray-700 md:grid-cols-4">
          <div><span className="text-gray-500">Player:</span> {v.player.name} <span className="text-xs text-gray-400">({v.player.model})</span></div>
          <div><span className="text-gray-500">Judge:</span> {v.judge.name} <span className="text-xs text-gray-400">({v.judge.model})</span></div>
          <div><span className="text-gray-500">Seed:</span> <span className="font-mono">{v.seed}</span></div>
          <div><span className="text-gray-500">Max mistakes:</span> {v.maxMistakes} · retries {v.config.maxInvalidRetries} · {v.config.conversationMode}</div>
          <div><span className="text-gray-500">Started:</span> {fmtDate(v.startedAt)}</div>
          <div><span className="text-gray-500">Duration:</span> {running ? "running…" : fmtDuration(v.durationMs)}</div>
        </div>
        {v.error && <ErrorBox error={`Game error (${v.error.kind}${v.error.providerStatus ? ` ${v.error.providerStatus}` : ""}): ${v.error.message}`} />}
        <ErrorBox error={error} />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Board</h2>
          <div className="text-sm">
            Mistakes: <b>{v.mistakesMade} / {v.maxMistakes}</b>
          </div>
        </div>
        {v.board.solvedGroups.map((g) => (
          <div key={g.category} className={`rounded-lg px-4 py-3 text-center ${colorClass(g.color)}`}>
            <div className="font-bold uppercase">{g.category}</div>
            <div className="text-sm">{g.words.join(", ")}</div>
          </div>
        ))}
        {v.board.remainingTiles.length > 0 && (
          <div className="grid grid-cols-4 gap-2">
            {v.board.remainingTiles.map((t) => (
              <div key={t} className="flex h-16 items-center justify-center rounded-lg bg-stone-200 px-1 text-center text-sm font-bold uppercase">
                {t}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h2 className="font-semibold">Play-by-play</h2>
        {v.turns.length === 0 && <div className="text-sm text-gray-500">Waiting for the first move…</div>}
        {v.turns.map((t) => (
          <TurnCard key={t.turn} turn={t} />
        ))}
      </div>

      {v.answers && (
        <div className="space-y-2">
          <h2 className="font-semibold">Answers</h2>
          {v.answers.map((g) => {
            const solved = v.board.solvedGroups.some((s) => s.category === g.category);
            return (
              <div key={g.category} className={`rounded-lg px-4 py-3 text-center ${colorClass(g.color)} ${solved ? "" : "opacity-60"}`}>
                <div className="font-bold uppercase">
                  {g.category} {!solved && <span className="text-xs font-normal normal-case">(not solved)</span>}
                </div>
                <div className="text-sm">{g.words.join(", ")}</div>
              </div>
            );
          })}
          <h2 className="pt-2 font-semibold">Summary</h2>
          <HowSolvedCard s={v.summary} debrief={v.debrief} />
          <SummaryGrid s={v.summary} />
        </div>
      )}
    </div>
  );
}
