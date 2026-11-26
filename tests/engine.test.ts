import { describe, expect, it } from "vitest";
import { ChatJudge } from "@/adapters/chat-judge";
import { MockAdapter } from "@/adapters/mock";
import type { MockScript } from "@/adapters/mock";
import { runGame } from "@/engine/game";
import type { RunGameDeps } from "@/engine/game";
import { JudgeParseError, ProviderError } from "@/engine/ports";
import type { ChatAdapter, JudgeAdapter } from "@/engine/ports";
import { GameLogSchema } from "@/engine/schemas";
import type { GameConfig, GameEvent, GameLog, PlayerState } from "@/engine/types";
import { G, PUZZLE, reply, snapshot } from "./helpers";

const GUIDE = "PLAYER GUIDE TEXT";
const JUDGE_PROMPT = "JUDGE SYSTEM PROMPT";

function config(over: Partial<GameConfig> = {}): GameConfig {
  return {
    gameId: "game-1",
    puzzle: PUZZLE,
    playerProfile: snapshot({ name: "player" }),
    judgeProfile: snapshot({ name: "judge" }),
    maxMistakes: 10,
    maxInvalidRetries: 2,
    conversationMode: "history",
    seed: 12345,
    ...over,
  };
}

function scripted(responses: (string | { error: { kind: string; status?: number } })[]): MockAdapter {
  return new MockAdapter({ mode: "scripted", responses } as MockScript);
}

function judgeChat(verdict: "yes" | "no" = "yes"): MockAdapter {
  return new MockAdapter({ mode: "judge", verdict });
}

async function play(
  responses: Parameters<typeof scripted>[0],
  over: Partial<GameConfig> = {},
  deps: Partial<RunGameDeps> = {},
) {
  const player = scripted(responses);
  const judgeAdapter = judgeChat();
  const events: GameEvent[] = [];
  const log = await runGame(config(over), {
    player,
    judge: new ChatJudge(judgeAdapter, JUDGE_PROMPT),
    playerGuide: GUIDE,
    retryDelaysMs: [0, 0, 0],
    onEvent: (e) => {
      events.push(e);
    },
    ...deps,
  });
  return { log, player, judgeAdapter, events };
}

function states(log: GameLog): PlayerState[] {
  return log.turns.flatMap((t) => t.attempts.map((a) => a.stateSent));
}

const PERFECT = [reply(G.keys, { connection: "Things with keys" }), reply(G.ball, { connection: "___ball" }), reply(G.fly, { connection: "___fly" }), reply(G.fish, { connection: "Fish" })];

describe("runGame", () => {
  it("1. perfect game: won, 0 mistakes, judge called 4 times including the last group", async () => {
    const { log, judgeAdapter, player } = await play(PERFECT);
    expect(log.status).toBe("won");
    expect(log.summary.mistakesMade).toBe(0);
    expect(log.summary.groupsSolved).toBe(4);
    expect(judgeAdapter.calls).toHaveLength(4);
    expect(player.calls).toHaveLength(4);
    expect(log.turns.every((t) => t.guess?.connectionCorrect === true)).toBe(true);
    expect(log.result.solvedGroupsInOrder).toEqual(["Things with keys", "___BALL", "___FLY", "Types of fish"]);
    expect(log.result.unsolvedGroups).toEqual([]);
    expect(log.summary.connectionsJudged).toBe(4);
    expect(log.summary.connectionsCorrect).toBe(4);
    // Solved groups listed in solve order, remaining tiles keep board order.
    const last = states(log)[3];
    expect(last.solved_groups.map((g) => g.category)).toEqual(["Things with keys", "___BALL", "___FLY"]);
    expect(last.solved_groups[0].color).toBe("green");
    expect(last.remaining_tiles).toEqual(log.initialBoard.filter((w) => G.fish.includes(w)));
  });

  it("2. loss: ends exactly at maxMistakes with no further calls (maxMistakes = 3)", async () => {
    const wrong = [
      reply(["BASS", "PIANO", "FIRE", "FOOT"]),
      reply(["SOLE", "MAP", "BUTTER", "BASKET"]),
      reply(["PIKE", "LOCK", "DRAGON", "SNOW"]),
      reply(["PERCH", "KEYBOARD", "HORSE", "EYE"]),
    ];
    const { log, player } = await play(wrong, { maxMistakes: 3 });
    expect(log.status).toBe("lost");
    expect(log.summary.mistakesMade).toBe(3);
    expect(player.calls).toHaveLength(3);
    expect(log.turns.map((t) => t.mistakesAfterTurn)).toEqual([1, 2, 3]);
    expect(states(log)[2].mistakes_remaining).toBe(1);
    expect(states(log)[0].max_mistakes).toBe(3);
    expect(log.result.unsolvedGroups).toHaveLength(4);
  });

  it("2b. correct guesses never count toward the limit", async () => {
    const { log } = await play(
      [reply(["BASS", "PIANO", "FIRE", "FOOT"]), reply(G.keys), reply(["SOLE", "BUTTER", "BASKET", "PIKE"])],
      { maxMistakes: 2 },
    );
    expect(log.status).toBe("lost");
    expect(log.summary.correctSets).toBe(1);
    expect(log.summary.mistakesMade).toBe(2);
  });

  it("3. one_away when 3 of 4 match an unsolved group; incorrect when at most 2 do", async () => {
    const { log } = await play(
      [reply(["BASS", "SOLE", "PIKE", "HORSE"]), reply(["BASS", "SOLE", "FIRE", "HORSE"])],
      { maxMistakes: 2 },
    );
    expect(log.turns[0].guess?.result).toBe("one_away");
    expect(log.turns[1].guess?.result).toBe("incorrect");
    expect(log.turns[0].guess).toMatchObject({ setCorrect: false, matchedGroup: null, connectionCorrect: null, judge: null });
    expect(states(log)[1].last_result).toBe("one_away");
    expect(log.summary.oneAwayGuesses).toBe(1);
    expect(log.summary.incorrectGuesses).toBe(1);
  });

  it("3b. one_away only counts unsolved groups", async () => {
    // After solving fish, 3 fish + 1 other is invalid (fish tiles gone), so use keys: 3 keys + 1 fly.
    const { log } = await play([reply(G.fish), reply(["PIANO", "MAP", "LOCK", "FIRE"])], { maxMistakes: 1 });
    expect(log.turns[1].guess?.result).toBe("one_away");
  });

  it("4. repeated wrong guess (different order and case) is already_guessed, no mistake, not in previous_guesses", async () => {
    const { log } = await play(
      [reply(["BASS", "PIANO", "FIRE", "FOOT"]), reply(["foot", "Fire", "piano", "bass"]), ...PERFECT],
    );
    expect(log.status).toBe("won");
    const second = log.turns[1].attempts[0];
    expect(second.outcome).toBe("already_guessed");
    expect(log.summary.mistakesMade).toBe(1);
    expect(log.summary.alreadyGuessedReplies).toBe(1);
    const st = states(log)[2];
    expect(st.last_result).toBe("already_guessed");
    expect(st.last_error).toBe("You already guessed this set of four.");
    expect(st.previous_guesses).toHaveLength(1);
    expect(st.retries_remaining).toBe(1);
  });

  it("5. invalid replies each give a specific last_error; fenced JSON is accepted", async () => {
    const bad: [string, RegExp][] = [
      ["I think the answer is fish", /not valid JSON/],
      [reply(["BASS", "SOLE", "PIKE"]), /exactly 4 tiles; you sent 3/],
      [reply(["BASS", "SOLE", "PIKE", "HORSES"]), /"HORSES" is not on the board/],
      [reply(["BASS", "SOLE", "PIKE", "bass"]), /appears more than once/],
      [JSON.stringify({ action: "guess", words: G.fish, word_links: Object.fromEntries(G.fish.map((w) => [w, "x"])) }), /"connection" is missing or empty/],
      [reply(G.fish, { links: { BASS: "a", SOLE: "b", PIKE: "c", PIANO: "d" } }), /"word_links" must have exactly one entry.*Missing: "PERCH".*Unexpected: "PIANO"/],
    ];
    const fenced = "```json\n" + reply(G.keys) + "\n```";
    const afterSolve: [string, RegExp] = [reply(["PIANO", "BASS", "SOLE", "PIKE"]), /"PIANO" is in an already solved group/];
    const responses = [...bad.map((b) => b[0]), fenced, afterSolve[0], reply(G.fish), reply(G.ball), reply(G.fly)];
    const { log } = await play(responses, { maxInvalidRetries: 20 });
    expect(log.status).toBe("won");

    const turn1 = log.turns[0];
    expect(turn1.attempts).toHaveLength(bad.length + 1);
    bad.forEach(([, re], i) => {
      expect(turn1.attempts[i].outcome).toBe("invalid");
      expect(turn1.attempts[i].error).toMatch(re);
      // The next state reports that error.
      expect(turn1.attempts[i + 1].stateSent.last_result).toBe("invalid");
      expect(turn1.attempts[i + 1].stateSent.last_error).toMatch(re);
    });
    expect(turn1.attempts[0].parsed).toBeNull();
    expect(turn1.attempts[0].rawResponse).toBe("I think the answer is fish");
    expect(turn1.guess?.result).toBe("correct"); // the fenced reply

    const turn2 = log.turns[1];
    expect(turn2.attempts[0].outcome).toBe("invalid");
    expect(turn2.attempts[0].error).toMatch(afterSolve[1]);
    expect(turn2.attempts[1].stateSent.last_error).toMatch(afterSolve[1]);
    expect(log.summary.invalidReplies).toBe(bad.length + 1);
    expect(log.summary.mistakesMade).toBe(0);
  });

  it("5b. JSON with surrounding prose is accepted via first {...} extraction", async () => {
    const { log } = await play([`Here is my guess: ${reply(G.fish)} Good luck!`, reply(G.keys), reply(G.ball), reply(G.fly)]);
    expect(log.status).toBe("won");
    expect(log.summary.invalidReplies).toBe(0);
  });

  it("6. retry exhaustion: 3 rejections with maxInvalidRetries=2 is one penalty; retries reset next turn", async () => {
    const { log } = await play(["x", "y", "z", "w", ...PERFECT]);
    expect(log.status).toBe("won");
    const t1 = log.turns[0];
    expect(t1.attempts.map((a) => a.stateSent.retries_remaining)).toEqual([2, 1, 0]);
    expect(t1.penalty).toEqual({ reason: "retries_exhausted", lastOutcome: "invalid" });
    expect(t1.guess).toBeNull();
    expect(t1.mistakesAfterTurn).toBe(1);
    const t2 = log.turns[1];
    expect(t2.attempts[0].stateSent.retries_remaining).toBe(2);
    expect(t2.attempts[0].stateSent.mistakes_made).toBe(1);
    expect(t2.attempts[0].stateSent.last_error).toMatch(/This counted as a mistake\.$/);
    expect(log.summary.penalties).toBe(1);
    expect(log.summary.mistakesMade).toBe(1);
    expect(log.summary.rejectedReplies).toBe(4);
  });

  it("6b. maxInvalidRetries = 0: the first rejection is a penalty", async () => {
    const { log } = await play(["nope", ...PERFECT], { maxInvalidRetries: 0 });
    expect(log.turns[0].attempts).toHaveLength(1);
    expect(log.turns[0].penalty?.lastOutcome).toBe("invalid");
    expect(log.summary.mistakesMade).toBe(1);
  });

  it("6c. penalties can end the game", async () => {
    const { log, player } = await play(["a", "b", "c", "d"], { maxInvalidRetries: 1, maxMistakes: 2 });
    expect(log.status).toBe("lost");
    expect(player.calls).toHaveLength(4);
    expect(log.summary.penalties).toBe(2);
  });

  it("7. missing confidence or reasoning gives a warning, not a rejection", async () => {
    const { log } = await play([
      reply(G.fish, { confidence: null }),
      reply(G.keys, { reasoning: null }),
      reply(G.ball, { confidence: 7 }),
      reply(G.fly),
    ]);
    expect(log.status).toBe("won");
    expect(log.turns[0].attempts[0].warnings.join(" ")).toMatch(/confidence/);
    expect(log.turns[0].guess?.confidence).toBeNull();
    expect(log.turns[1].attempts[0].warnings.join(" ")).toMatch(/reasoning/);
    expect(log.turns[1].guess?.reasoning).toBeNull();
    expect(log.turns[2].guess?.confidence).toBeNull();
    expect(log.turns[3].attempts[0].warnings).toEqual([]);
    expect(log.turns[3].guess?.confidence).toBe(0.8);
  });

  describe("8. judge", () => {
    it("yes -> true, no -> false", async () => {
      const verdicts = ["yes", "no", "yes", "no"];
      let i = 0;
      const judgeChatAdapter: ChatAdapter = {
        complete: async () => ({ text: JSON.stringify({ verdict: verdicts[i++].toUpperCase(), rationale: "r" }), latencyMs: 1, raw: null }),
      };
      const { log } = await play(PERFECT, {}, { judge: new ChatJudge(judgeChatAdapter, JUDGE_PROMPT) });
      expect(log.turns.map((t) => t.guess?.connectionCorrect)).toEqual([true, false, true, false]);
      expect(log.turns[0].guess?.judge).toMatchObject({ status: "ok", verdict: "yes", rationale: "r", attempts: 1, confidence: null, probabilities: null, modelVersion: null });
      expect(log.summary.connectionsCorrect).toBe(2);
    });

    it("unparsable 3 times -> null with status error, game continues", async () => {
      let calls = 0;
      const judgeChatAdapter: ChatAdapter = {
        complete: async () => {
          calls++;
          return { text: calls <= 3 ? "I'd say yes" : '{"verdict":"yes","rationale":"ok"}', latencyMs: 1, raw: null };
        },
      };
      const { log } = await play(PERFECT, {}, { judge: new ChatJudge(judgeChatAdapter, JUDGE_PROMPT) });
      expect(log.status).toBe("won");
      const j = log.turns[0].guess!;
      expect(j.connectionCorrect).toBeNull();
      expect(j.judge?.status).toBe("error");
      expect(j.judge?.attempts).toBe(3);
      expect(j.judge?.rawResponse).toBe("I'd say yes");
      expect(j.judge?.error?.kind).toBe("parse_error");
      expect(log.turns[1].guess?.connectionCorrect).toBe(true);
      expect(log.summary.judgeErrors).toBe(1);
      expect(log.summary.connectionsJudged).toBe(3);
    });

    it("succeeds on a parse retry", async () => {
      let calls = 0;
      const judge: JudgeAdapter = {
        promptFile: "x",
        promptSha256: "0".repeat(64),
        judge: async () => {
          if (++calls === 1) throw new JudgeParseError("bad", { requestSent: {}, rawResponse: "?" });
          return { verdict: "yes", rationale: null, confidence: 0.9, probabilities: { yes: 0.9, no: 0.1 }, requestSent: {}, rawResponse: "{}", raw: {}, latencyMs: 1, modelVersion: "jev-1" };
        },
      };
      const { log } = await play(PERFECT, {}, { judge });
      expect(log.turns[0].guess?.judge).toMatchObject({ status: "ok", attempts: 2, modelVersion: "jev-1", confidence: 0.9 });
    });

    it("judge provider error is recorded and the game continues", async () => {
      const judge: JudgeAdapter = {
        promptFile: "x",
        promptSha256: "0".repeat(64),
        judge: async () => {
          throw new ProviderError("auth", "bad key", { status: 401 });
        },
      };
      const { log } = await play(PERFECT, {}, { judge });
      expect(log.status).toBe("won");
      expect(log.turns[0].guess?.judge).toMatchObject({ status: "error", attempts: 1, error: { kind: "auth", providerStatus: 401 } });
      expect(log.summary.judgeErrors).toBe(4);
    });
  });

  it("9. chat judge request contains only the official category and the player's connection", async () => {
    const { judgeAdapter } = await play([reply(G.fly, { connection: "Words before fly", reasoning: "SECRET-REASONING", links: { FIRE: "SECRET-LINK", BUTTER: "b", DRAGON: "d", HORSE: "h" } }), reply(G.fish), reply(G.keys), reply(G.ball)]);
    const req = judgeAdapter.calls[0];
    expect(req.system).toBe(JUDGE_PROMPT);
    expect(req.messages).toEqual([{ role: "user", content: JSON.stringify({ official_category: "___FLY", proposed_connection: "Words before fly" }) }]);
    const all = JSON.stringify(judgeAdapter.calls);
    for (const leak of ["SECRET", "FIRE", "BUTTER", "remaining_tiles"]) expect(all).not.toContain(leak);
  });

  it("10. history mode: Nth request has all earlier messages in order, including rejected replies, never judge output", async () => {
    const responses = ["garbage reply", reply(G.fish), reply(G.keys), reply(G.ball), reply(G.fly)];
    const { player, log } = await play(responses);
    expect(player.calls).toHaveLength(5);
    player.calls.forEach((req, n) => {
      expect(req.system).toBe(GUIDE);
      expect(req.messages).toHaveLength(2 * n + 1);
      req.messages.forEach((m, k) => expect(m.role).toBe(k % 2 === 0 ? "user" : "assistant"));
      for (let k = 0; k < n; k++) expect(req.messages[2 * k + 1].content).toBe(responses[k]);
      expect(JSON.stringify(req.messages)).not.toMatch(/verdict|rationale|Mock judge/);
      expect(log.turns.flatMap((t) => t.attempts)[n].messagesInRequest).toBe(2 * n + 1);
    });
    // The rejected reply is followed by a state explaining it.
    expect(JSON.parse(player.calls[1].messages[2].content).last_result).toBe("invalid");
    expect(log.conversation).toEqual([...player.calls[4].messages, { role: "assistant", content: responses[4] }]);
  });

  it("10b. stateless mode: each request has exactly one user message", async () => {
    const { player, log } = await play(["garbage", ...PERFECT], { conversationMode: "stateless" });
    expect(player.calls).toHaveLength(5);
    for (const req of player.calls) {
      expect(req.messages).toHaveLength(1);
      expect(req.messages[0].role).toBe("user");
    }
    expect(log.turns.flatMap((t) => t.attempts).every((a) => a.messagesInRequest === 1)).toBe(true);
    expect(JSON.parse(player.calls[1].messages[0].content).last_result).toBe("invalid");
  });

  it("12. a typesafe profile is rejected as the player", async () => {
    await expect(play(PERFECT, { playerProfile: snapshot({ provider: "typesafe" }) })).rejects.toThrow(/judge/);
  });

  it("13. player provider error after retries -> status error, no mistake", async () => {
    const err = { error: { kind: "server", status: 503 } };
    const { log, player } = await play([reply(G.fish), err, err, err, err]);
    expect(player.calls).toHaveLength(5); // 1 ok + 1 call + 3 retries
    expect(log.status).toBe("error");
    expect(log.error).toMatchObject({ kind: "server", providerStatus: 503 });
    expect(log.summary.mistakesMade).toBe(0);
    expect(log.summary.rejectedReplies).toBe(0);
    const failed = log.turns[1].attempts[0];
    expect(failed.outcome).toBeNull();
    expect(failed.error).toMatch(/Provider error \(server\)/);
    expect(log.endedAt).not.toBeNull();
  });

  it("13b. provider errors recover within retries; auth errors are not retried", async () => {
    const { log } = await play([{ error: { kind: "rate_limit", status: 429 } }, { error: { kind: "network" } }, ...PERFECT]);
    expect(log.status).toBe("won");
    expect(log.summary.playerAttempts).toBe(4);

    const r = await play([{ error: { kind: "auth", status: 401 } }, ...PERFECT]);
    expect(r.player.calls).toHaveLength(1);
    expect(r.log.status).toBe("error");
    expect(r.log.error?.kind).toBe("auth");
  });

  it("14. same puzzle + seed -> same initial board; different seeds differ", async () => {
    const a = await play(PERFECT, { seed: 777 });
    const b = await play(PERFECT, { seed: 777 });
    const c = await play(PERFECT, { seed: 778 });
    expect(a.log.initialBoard).toEqual(b.log.initialBoard);
    expect(a.log.initialBoard).not.toEqual(c.log.initialBoard);
    expect(a.log.turns[0].attempts[0].stateSent.remaining_tiles).toEqual(a.log.initialBoard);
  });

  it("14b. a seed is generated and recorded when omitted", async () => {
    const { log } = await play(PERFECT, { seed: null });
    expect(Number.isInteger(log.config.seed)).toBe(true);
    expect(log.config.seed).toBeGreaterThanOrEqual(0);
  });

  it("16. log matches the section 11 schema and contains no API key", async () => {
    const secret = "sk-SUPERSECRET-1234";
    const { log } = await play(["bad", reply(["BASS", "PIANO", "FIRE", "FOOT"]), ...PERFECT]);
    const parsed = GameLogSchema.safeParse(log);
    if (!parsed.success) console.error(parsed.error.issues);
    expect(parsed.success).toBe(true);
    expect(JSON.stringify(log)).not.toContain(secret);
    expect(log.prompts.judgePromptFile).toBe("judge_system.md");
    expect(log.durationMs).toBeGreaterThanOrEqual(0);
    expect(log.summary).toMatchObject({ scoredGuesses: 5, correctSets: 4, incorrectGuesses: 1, invalidReplies: 1, playerAttempts: 6, mistakesMade: 1 });
  });

  it("17. cancellation produces status cancelled and a partial log", async () => {
    const controller = new AbortController();
    const { log, player } = await play(PERFECT, {}, {
      signal: controller.signal,
      onEvent: (e) => {
        if (e.type === "attempt_started" && e.payload.turn === 2) controller.abort();
      },
    });
    expect(log.status).toBe("cancelled");
    expect(log.turns).toHaveLength(2);
    expect(log.turns[0].guess?.result).toBe("correct");
    expect(log.summary.groupsSolved).toBe(1);
    expect(player.calls).toHaveLength(1);
    expect(GameLogSchema.safeParse(log).success).toBe(true);
  });

  it("uses the injected clock", async () => {
    let t = Date.parse("2026-11-26T15:00:00.000Z");
    const { log } = await play(PERFECT, {}, { now: () => new Date((t += 1000)) });
    expect(log.startedAt).toBe("2026-11-26T15:00:01.000Z");
    expect(log.durationMs).toBeGreaterThan(0);
  });
});
