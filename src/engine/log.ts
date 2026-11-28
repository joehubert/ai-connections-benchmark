import { stateMessage } from "./prompts";
import type {
  ChatMessage,
  DebriefRecord,
  GameErrorInfo,
  GameEvent,
  GameLog,
  GameStartedPayload,
  GameStatus,
  GameSummary,
  Turn,
} from "./types";

/**
 * Build the full game log (section 11) from the event stream. Used both by the
 * engine (final log) and by the DB layer (partial logs for running/crashed games).
 */
export function assembleLog(events: GameEvent[], opts: { statusOverride?: GameStatus; endedAtOverride?: string | null } = {}): GameLog {
  const started = events.find((e) => e.type === "game_started");
  if (!started || started.type !== "game_started") throw new Error("Event stream has no game_started event");
  const s: GameStartedPayload = started.payload;

  const turns: Turn[] = [];
  const turnFor = (n: number): Turn => {
    let t = turns.find((x) => x.turn === n);
    if (!t) {
      t = { turn: n, attempts: [], guess: null, penalty: null, mistakesAfterTurn: null };
      turns.push(t);
    }
    return t;
  };

  let status: GameStatus = "running";
  let endedAt: string | null = null;
  let error: GameErrorInfo | null = null;
  let debrief: DebriefRecord | null = null;

  for (const e of events) {
    switch (e.type) {
      case "attempt_started": {
        const p = e.payload;
        turnFor(p.turn).attempts.push({
          attempt: p.attempt,
          startedAt: p.startedAt,
          stateSent: p.stateSent,
          messagesInRequest: p.messagesInRequest,
          rawResponse: null,
          parsed: null,
          outcome: null,
          error: null,
          warnings: [],
          latencyMs: null,
          usage: null,
        });
        break;
      }
      case "attempt_completed": {
        const p = e.payload;
        const a = turnFor(p.turn).attempts.find((x) => x.attempt === p.attempt);
        if (a) {
          Object.assign(a, {
            rawResponse: p.rawResponse,
            parsed: p.parsed,
            outcome: p.outcome,
            error: p.error,
            warnings: p.warnings,
            latencyMs: p.latencyMs,
            usage: p.usage,
            raw: p.raw,
          });
        }
        break;
      }
      case "attempt_failed": {
        const a = turnFor(e.payload.turn).attempts.find((x) => x.attempt === e.payload.attempt);
        if (a) a.error = `Provider error (${e.payload.error.kind}): ${e.payload.error.message}`;
        break;
      }
      case "guess_scored": {
        const t = turnFor(e.payload.turn);
        t.guess = { ...e.payload.guess, connectionCorrect: null, judge: null };
        t.mistakesAfterTurn = e.payload.mistakesMade;
        break;
      }
      case "penalty": {
        const t = turnFor(e.payload.turn);
        t.penalty = e.payload.penalty;
        t.mistakesAfterTurn = e.payload.mistakesMade;
        break;
      }
      case "judge_completed": {
        const t = turnFor(e.payload.turn);
        if (t.guess) {
          t.guess.connectionCorrect = e.payload.connectionCorrect;
          t.guess.judge = e.payload.judge;
        }
        break;
      }
      case "debrief_completed":
        debrief = e.payload.debrief;
        break;
      case "game_finished":
        status = e.payload.status;
        endedAt = e.payload.endedAt;
        break;
      case "game_error":
        status = "error";
        endedAt = e.payload.endedAt;
        error = e.payload.error;
        break;
      case "game_cancelled":
        status = "cancelled";
        endedAt = e.payload.endedAt;
        break;
    }
  }

  if (opts.statusOverride) status = opts.statusOverride;
  if (opts.endedAtOverride !== undefined && endedAt === null) endedAt = opts.endedAtOverride;

  // The player conversation: one user message per attempt, one assistant message per reply.
  const conversation: ChatMessage[] = [];
  for (const t of turns) {
    for (const a of t.attempts) {
      conversation.push({ role: "user", content: stateMessage(a.stateSent) });
      if (a.rawResponse !== null) conversation.push({ role: "assistant", content: a.rawResponse });
    }
  }
  for (const a of debrief?.attempts ?? []) {
    conversation.push({ role: "user", content: a.messageSent });
    if (a.rawResponse !== null) conversation.push({ role: "assistant", content: a.rawResponse });
  }

  const solvedGroupsInOrder = turns
    .filter((t) => t.guess?.result === "correct" && t.guess.matchedGroup)
    .map((t) => t.guess!.matchedGroup!.category);
  const unsolvedGroups = s.puzzle.groups.map((g) => g.category).filter((c) => !solvedGroupsInOrder.includes(c));

  return {
    schemaVersion: 1,
    gameId: s.gameId,
    status,
    startedAt: s.startedAt,
    endedAt,
    durationMs: endedAt ? Date.parse(endedAt) - Date.parse(s.startedAt) : null,
    config: s.config,
    prompts: s.prompts,
    playerModel: s.playerModel,
    judgeModel: s.judgeModel,
    puzzle: s.puzzle,
    initialBoard: s.initialBoard,
    turns,
    conversation,
    result: { solvedGroupsInOrder, unsolvedGroups },
    debrief,
    summary: computeSummary(turns, debrief),
    error,
  };
}

export function computeSummary(turns: Turn[], debrief: DebriefRecord | null = null): GameSummary {
  const sm: GameSummary = {
    groupsSolved: 0,
    mistakesMade: 0,
    scoredGuesses: 0,
    correctSets: 0,
    oneAwayGuesses: 0,
    incorrectGuesses: 0,
    connectionsJudged: 0,
    connectionsCorrect: 0,
    judgeErrors: 0,
    rejectedReplies: 0,
    invalidReplies: 0,
    alreadyGuessedReplies: 0,
    truncatedReplies: 0,
    penalties: 0,
    playerAttempts: 0,
    playerTokens: { input: 0, output: 0 },
    judgeTokens: { input: 0, output: 0 },
    howSolved:
      debrief?.status === "ok" && debrief.howSolved !== null && debrief.usedWebSearch !== null
        ? { description: debrief.howSolved, usedWebSearch: debrief.usedWebSearch }
        : null,
  };
  for (const t of turns) {
    for (const a of t.attempts) {
      sm.playerAttempts++;
      if (a.outcome === "invalid") sm.invalidReplies++;
      if (a.outcome === "already_guessed") sm.alreadyGuessedReplies++;
      if (a.outcome === "truncated") sm.truncatedReplies++;
      sm.playerTokens.input += a.usage?.inputTokens ?? 0;
      sm.playerTokens.output += a.usage?.outputTokens ?? 0;
    }
    if (t.penalty) {
      sm.penalties++;
      sm.mistakesMade++;
    }
    const g = t.guess;
    if (g) {
      sm.scoredGuesses++;
      if (g.result === "correct") {
        sm.correctSets++;
        sm.groupsSolved++;
      } else {
        sm.mistakesMade++;
        if (g.result === "one_away") sm.oneAwayGuesses++;
        else sm.incorrectGuesses++;
      }
      if (g.judge) {
        if (g.judge.status === "ok") sm.connectionsJudged++;
        else sm.judgeErrors++;
        if (g.connectionCorrect === true) sm.connectionsCorrect++;
        sm.judgeTokens.input += g.judge.usage?.inputTokens ?? 0;
        sm.judgeTokens.output += g.judge.usage?.outputTokens ?? 0;
      }
    }
  }
  // Debrief calls are player spend too, though not game attempts.
  for (const a of debrief?.attempts ?? []) {
    sm.playerTokens.input += a.usage?.inputTokens ?? 0;
    sm.playerTokens.output += a.usage?.outputTokens ?? 0;
  }
  sm.rejectedReplies = sm.invalidReplies + sm.alreadyGuessedReplies + sm.truncatedReplies;
  return sm;
}
