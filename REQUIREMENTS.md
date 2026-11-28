# Connections Eval: Requirements for Implementation

This document tells an AI coding agent what to build. Read it fully before writing code. Where this document gives a specific format, name, or rule, follow it exactly. Where it leaves a choice open, pick the simplest option that meets the requirement and note it in the README.

A companion file, `connections_agent_guide.md` (the **player guide**), is the instruction document sent to the model being tested. It defines the JSON the player model receives and returns. The engine described here must produce and accept exactly those formats. Place it in the repo at `prompts/player_guide.md`.

---

## 1. Purpose and Scope

### 1.1 Purpose
Build an application that has an AI model (the **player**) play the New York Times *Connections* puzzle, scores each guess, uses a second AI model (the **judge**) to decide whether the player's stated reason for each correct group is acceptable, and records a complete JSON log of every game.

The application exists to produce evaluation data about how well different AI models play Connections.

### 1.2 In scope
- A **game engine** usable as a TypeScript library and through HTTP endpoints.
- Loading puzzles from a structured JSON configuration.
- Configuring AI models (player and judge) through saved **model profiles**.
- Running one game: one puzzle, one player model, one judge model.
- A complete, downloadable JSON log of each game.
- A simple web UI to manage models and puzzles, start a game, watch it play out, and view or download past games.

### 1.3 Out of scope (do not build)
- Comparing models, leaderboards, aggregate statistics, batch runs, or charts. Analysis of the logs is a separate project. The logs must contain everything that project needs (section 11).
- User accounts, login, or multi-user support. This is a local, single-user tool.
- Human play.
- Scraping or downloading puzzles from the NYT.
- Deployment to serverless platforms (see 3.2).

---

## 2. Glossary

| Term | Meaning |
|---|---|
| **Puzzle** | 16 words split into 4 groups of 4, each group with an official category name. |
| **Tile** | One of the 16 words or phrases on the board. |
| **Group** | 4 tiles that share a connection, plus its official category and optional difficulty level. |
| **Player** | The AI model being evaluated. |
| **Judge** | The AI model that decides whether the player's stated connection matches the official category. The user will start with a model called Jev. |
| **Model profile** | Saved settings for calling one model: provider, model name, endpoint, API key, parameters. |
| **Attempt** | One request to the player and its reply. |
| **Scored guess** | A valid, non-repeated guess that the engine evaluates as `correct`, `one_away`, or `incorrect`. |
| **Rejected reply** | A reply that is `invalid` (unusable), `already_guessed` (repeats a previous scored guess), or `truncated` (cut off at the output token limit; never costs a mistake, see 6.5a). |
| **Turn** | A sequence of attempts that ends in either one scored guess or one retry-exhaustion penalty. |
| **Mistake** | A scored guess that is `one_away` or `incorrect`, or a retry-exhaustion penalty. |

---

## 3. Technology Stack and Architecture

### 3.1 Stack (required)
- **Language:** TypeScript, `strict` mode on.
- **Framework:** Next.js (current stable, App Router) with React for the UI and Route Handlers for the HTTP API.
- **Database:** SQLite through `better-sqlite3`. Use Drizzle ORM for schema and migrations.
- **Validation:** Zod schemas for every JSON input: puzzles, model profiles, game configs, player replies, judge replies, and API request bodies.
- **Data exchange:** JSON everywhere (API bodies, stored configs, logs).
- **Styling:** Tailwind CSS.
- **Tests:** Vitest.
- **Provider SDKs:** `openai`, `@anthropic-ai/sdk`, `@google/genai`. (Plain `fetch` is acceptable instead of any SDK if simpler.)

### 3.2 Runtime
- The app runs locally with `next dev` or `next build && next start` on Node.js. All route handlers that touch the database or call models must use the Node.js runtime (`export const runtime = "nodejs"`).
- Games run as background async tasks inside the Node server process. This is acceptable because the app is local and single-instance. Do not design for serverless.
- On server start, any game left in `running` status must be marked `interrupted`.

### 3.3 Architecture
Keep the engine independent of Next.js so it can be called directly from code and tested without a server.

```
src/
  engine/        Pure TypeScript game logic. No Next.js, no DB imports.
    types.ts       Shared types (puzzle, state, action, log, etc.)
    schemas.ts     Zod schemas
    puzzle.ts      Puzzle validation and normalisation
    shuffle.ts     Seeded shuffle
    game.ts        Game loop / state machine (runGame)
    evaluate.ts    Guess evaluation (correct / one away / incorrect / repeat)
    parse.ts       Player and judge reply parsing
    prompts.ts     Builds player and judge requests
  adapters/      Model provider adapters (section 8)
  db/            Drizzle schema, migrations, repository functions
  services/      Glue: loads profiles/puzzles from DB, runs games in background,
                 writes events, decrypts keys
  app/           Next.js pages and /api route handlers
prompts/
  player_guide.md    The player guide (provided)
  judge_system.md    The judge system prompt for chat-model judges (section 7.2)
  judge_jev.json     The question sent to Jev (section 7.3)
data/
  app.db             SQLite file (gitignored)
```

The engine's main entry point:

```ts
runGame(config: GameConfig, deps: {
  player: ChatAdapter;          // section 8.1
  judge: JudgeAdapter;          // section 8.4
  playerGuide: string;          // contents of prompts/player_guide.md
  onEvent?: (event: GameEvent) => void | Promise<void>;  // for live updates and persistence
  signal?: AbortSignal;         // for cancellation
  now?: () => Date;             // injectable clock for tests
}): Promise<GameLog>
```

---

## 4. Puzzle Configuration

### 4.1 Format
A puzzle is submitted as JSON:

```json
{
  "id": "example-001",
  "name": "Example puzzle",
  "source": "Hand-written test puzzle",
  "groups": [
    { "category": "Types of fish",      "level": 0, "words": ["BASS", "SOLE", "PIKE", "PERCH"] },
    { "category": "Things with keys",   "level": 1, "words": ["PIANO", "MAP", "LOCK", "KEYBOARD"] },
    { "category": "___BALL",            "level": 2, "words": ["FOOT", "BASKET", "SNOW", "EYE"] },
    { "category": "___FLY",             "level": 3, "words": ["FIRE", "BUTTER", "DRAGON", "HORSE"] }
  ]
}
```

| Field | Required | Rules |
|---|---|---|
| `id` | No | String, unique among stored puzzles. If omitted, generate a UUID. |
| `name` | No | Display name. |
| `source` | No | Free text, e.g. the date of the original NYT puzzle. |
| `groups` | Yes | Exactly 4 groups. |
| `groups[].category` | Yes | Non-empty string. This is the official wording sent to the judge. |
| `groups[].level` | No | Integer 0–3. Maps to color: 0 yellow, 1 green, 2 blue, 3 purple. If omitted, color is `null`. |
| `groups[].words` | Yes | Exactly 4 non-empty strings. |

The API must also accept an array of puzzles in one upload; each is validated and stored independently, and the response reports per-puzzle success or errors.

### 4.2 Validation
Reject a puzzle, with a clear message naming the problem, if:
- There are not exactly 4 groups, or any group doesn't have exactly 4 words.
- Any word or category is empty after trimming.
- The 16 words are not unique after normalisation (4.3).
- Levels, when given, are not integers 0–3. (Duplicate levels are allowed but produce a warning in the response.)

### 4.3 Word normalisation
- **Display form:** the word as given in the puzzle, trimmed. This is what the player sees and must send back.
- **Comparison form:** trimmed, internal whitespace collapsed to one space, Unicode NFC, uppercased. Use this when matching player replies to tiles and when checking for duplicates.
- In logs and in the state sent to the player, always use the display form.

---

## 5. Model Profiles

### 5.1 Fields

```json
{
  "id": "uuid",
  "name": "GPT test - temp 0",
  "provider": "openai",
  "model": "gpt-5",
  "baseUrl": null,
  "apiKey": "sk-...",
  "apiKeyEnv": null,
  "temperature": 0,
  "maxOutputTokens": 16000,
  "timeoutMs": 300000,
  "extraParams": {}
}
```

| Field | Required | Rules |
|---|---|---|
| `id` | Generated | UUID. |
| `name` | Yes | Unique display label. |
| `provider` | Yes | One of `openai`, `anthropic`, `google`, `openai_compatible`, `typesafe`, `mock`. `typesafe` (Jev) profiles can only be used as the judge. |
| `model` | Yes | Model identifier sent to the provider. |
| `baseUrl` | Required for `openai_compatible` | Optional override for the others. |
| `apiKey` | One of `apiKey` / `apiKeyEnv` (except `mock`, and `openai_compatible` endpoints that need no key) | Stored encrypted (section 12). |
| `apiKeyEnv` | | Name of an environment variable holding the key, as an alternative to storing it. |
| `temperature` | No | If `null` or omitted, don't send it (some models reject it). |
| `maxOutputTokens` | No | Default 16000. Thinking tokens count against it on reasoning models. |
| `timeoutMs` | No | Default 300000. |
| `extraParams` | No | Object merged into the provider request body as-is, for provider-specific options (e.g. reasoning effort). |

Any chat-model profile (`openai`, `anthropic`, `google`, `openai_compatible`, `mock`) can be used as either player or judge; there is no role field. A `typesafe` profile is judge-only: the API must reject it as `playerProfileId` (400), and the UI must leave it out of the player list.

### 5.2 Connection test
Provide a "test" action. For chat models, send a trivial prompt (e.g. "Reply with the word OK."). For `typesafe`, send a one-question Noul request (state `"Hello there"`, instruction `"The text is a greeting"`). Report success, latency, and the reply (or the error).

### 5.3 The judge (Jev)
The user will start with **Jev**, from TypeSafe (docs: https://docs.typesafe.ai/introduction/quickstart). Jev is **not** a chat model: there are no messages. You send it a `state` and a set of typed questions, and it returns structured answers (section 8.5). It gets its own provider, `typesafe`, implemented as a judge adapter (section 8.4). For `typesafe` profiles, `model` defaults to `jev-latest`, `baseUrl` defaults to `https://api.typesafe.ai`, and `temperature` / `maxOutputTokens` are ignored. The user has said they will fix the Jev integration themselves if the generated code doesn't work with it, so keep it isolated in its own adapter file.

---

## 6. Game Rules and Engine Behaviour

### 6.1 Game configuration

```json
{
  "puzzleId": "example-001",
  "puzzle": null,
  "playerProfileId": "uuid",
  "judgeProfileId": "uuid",
  "maxMistakes": 10,
  "maxInvalidRetries": 2,
  "conversationMode": "history",
  "seed": null
}
```

| Field | Default | Rules |
|---|---|---|
| `puzzleId` / `puzzle` | | Exactly one: a stored puzzle's id, or an inline puzzle object (validated per 4.2 and stored before the game starts). |
| `playerProfileId` | | Required. |
| `judgeProfileId` | | Required. Any profile, including `typesafe`. May be the same profile as the player. |
| `maxMistakes` | 10 | Integer ≥ 1. |
| `maxInvalidRetries` | 2 | Integer ≥ 0. Number of rejected replies allowed per turn before a penalty. |
| `conversationMode` | `history` | `history`: the player sees the whole game so far as one conversation (6.4). `stateless`: each attempt sends only the current state, with no earlier messages; this is an experimental option for comparison. |
| `seed` | random | 32-bit unsigned integer for the shuffle. If omitted, generate one and record it. |

Defaults for `maxMistakes` and `maxInvalidRetries` must also be settable through environment variables (`DEFAULT_MAX_MISTAKES`, `DEFAULT_MAX_INVALID_RETRIES`).

### 6.2 Setup
1. Validate the config and load the puzzle and both profiles. Snapshot all three into the game record (later edits to a profile or puzzle must not change past games).
2. Shuffle the 16 tiles with a seeded PRNG (e.g. mulberry32 + Fisher–Yates) using `seed`. The same puzzle and seed must always produce the same order.
3. The shuffled order is the board order. When a group is solved, remove its tiles and keep the remaining tiles in their existing relative order. Don't reshuffle during a game.

### 6.3 Turn loop

```
mistakesMade = 0
while unsolved groups remain and mistakesMade < maxMistakes:
    retriesRemaining = maxInvalidRetries
    loop:                                         # one turn
        state = buildPlayerState(...)            # 6.4
        append user message JSON.stringify(state) to the conversation
        reply = call player (system = player guide, messages = conversation)   # 6.4
        append the reply text as an assistant message
        if provider error: handle per 6.8
        result = parse and validate reply        # 6.5
        if result is invalid and the provider hit its output token limit:   # 6.5a
            record the attempt as "truncated" (no retry used, no mistake)
            if this is the 3rd truncated reply this turn: end the game with status "error"
            continue
        if result is rejected (invalid / already_guessed):
            record the attempt
            if retriesRemaining == 0:
                mistakesMade += 1                # penalty; turn ends
                set last_result = that rejection, last_error = message + "This counted as a mistake."
                break
            retriesRemaining -= 1
            set last_result / last_error for the next attempt; continue
        evaluate guess                           # 6.6
        if correct: mark group solved; call judge (6.7)
        else: mistakesMade += 1
        set last_result = evaluation, last_error = null
        break
end
status = "won" if all groups solved else "lost"
```

- The game ends **immediately** when the last group is solved (won) or when `mistakesMade` reaches `maxMistakes` (lost). Do not make further player calls.
- The final group (the last 4 tiles) is not auto-solved; the player must submit it, and it is evaluated and judged like any other.
- Correct guesses never count toward the limit.

### 6.4 The player conversation and game state
The game should feel to the player like a person playing Connections: it remembers what it tried, what it was thinking, and how each guess turned out. So by default (`conversationMode: "history"`) the whole game is **one ongoing conversation**:

- **System prompt:** the full player guide (sent with every request).
- **Messages:** alternating `user` and `assistant` messages, in order, for every attempt so far in this game:
  - each `user` message is the game state below, as JSON, at the moment of that attempt;
  - each `assistant` message is the player's reply text exactly as received (its own guess, connection, word links, and reasoning).
- Rejected replies stay in the conversation, followed by the next state whose `last_result` / `last_error` explain the rejection. The player remembers its mistakes, including bad replies.
- The judge's verdicts never appear in the conversation.
- For reasoning models, the assistant message contains only the final text reply, not hidden reasoning.
- The conversation is bounded by the game rules (at most about `(maxMistakes + 4) × (maxInvalidRetries + 1)` attempts). If a provider rejects a request for being too long, treat it as a provider error (6.8).

With `conversationMode: "stateless"`, each request contains only the system prompt and one `user` message with the current state.

The state sent in each `user` message:

```json
{
  "remaining_tiles": ["..."],
  "solved_groups": [
    { "category": "Types of fish", "color": "yellow", "words": ["BASS", "SOLE", "PIKE", "PERCH"] }
  ],
  "max_mistakes": 10,
  "mistakes_made": 2,
  "mistakes_remaining": 8,
  "previous_guesses": [
    { "words": ["BASS", "PIANO", "FIRE", "FOOT"], "result": "incorrect" }
  ],
  "last_result": "incorrect",
  "last_error": null,
  "retries_remaining": 2
}
```

- `remaining_tiles`: display forms, in board order.
- `solved_groups`: in the order solved, with the official category, color (or `null`), and the group's words in puzzle order.
- `previous_guesses`: scored guesses only, in order, with the words as the player sent them mapped to display forms. Results are `correct`, `one_away`, or `incorrect`. The player's connection and reasoning are **not** included.
- `last_result`: `null` on the first attempt of the game; otherwise the outcome of the previous attempt: `correct`, `one_away`, `incorrect`, `invalid`, `already_guessed`, or `truncated`.
- `last_error`: a short, specific message when `last_result` is `invalid` or `already_guessed` (e.g. `"\"words\" must contain exactly 4 tiles; you sent 3."`, `"\"HORSES\" is not on the board."`, `"You already guessed this set of four."`), otherwise `null`.
- `retries_remaining`: rejected replies still allowed this turn before a penalty.
- The judge's verdicts are **never** revealed to the player.

### 6.5 Parsing and validating the player's reply
1. Take the reply text. If it is wrapped in a Markdown code fence (```` ```json ... ``` ```` or ```` ``` ... ``` ````), use the fenced content. Otherwise, if the text isn't valid JSON on its own, extract the first top-level `{ ... }` object and try that. If nothing parses, the reply is `invalid`.
2. Validate against this schema (Zod). Unknown extra fields are ignored.

| Field | Rule |
|---|---|
| `action` | Must equal `"guess"`. |
| `words` | Array of exactly 4 strings. |
| `connection` | Non-empty string after trimming. |
| `word_links` | Object with exactly 4 entries whose keys match the 4 `words` (compared in normalised form), each a non-empty string. |
| `confidence` | Number 0–1. If missing or out of range, record `null` and a warning; do **not** reject for this. |
| `reasoning` | String. If missing, record `null` and a warning; do not reject. |

3. Check the words against the board, in normalised form. Reject as `invalid` if any word isn't in `remaining_tiles` (including words from solved groups), or the same tile appears twice.
4. If the set of 4 (as a set, order ignored) equals a previous **scored** guess, reject as `already_guessed`.
5. Otherwise it is a valid guess. Map each word to its display form.

### 6.5a Truncated replies
Adapters report when the provider stopped at the output token limit (OpenAI `finish_reason: "length"`, Gemini `finishReason: "MAX_TOKENS"`, Anthropic `stop_reason: "max_tokens"`). Reasoning models spend thinking tokens against `maxOutputTokens`, so a low limit can leave nothing for the answer. Running out of tokens is a configuration problem, not play, so:
- A truncated reply that fails to parse is recorded with outcome `truncated`. It costs no mistake and uses no retry. `last_error` tells the player its reply was cut off and to answer more briefly. (A truncated reply that still parses is accepted normally.)
- After 3 truncated replies in one turn, the game ends with status `error` (`error.kind: "output_truncated"`), naming the token limit so the profile can be fixed.
- In `history` mode an empty truncated reply is sent back as a short placeholder, because some providers reject empty assistant messages.

### 6.6 Evaluating a valid guess
- `correct`: the 4 tiles are exactly the words of one unsolved group.
- `one_away`: not correct, but 3 of the 4 tiles belong to the same unsolved group.
- `incorrect`: anything else.

### 6.7 Judging the connection
For every `correct` guess, including the final group, call the judge through its `JudgeAdapter` (section 8.4) with the group's official category and the player's connection:
- **Only** the official category and the player's `connection` are sent; never `word_links`, `reasoning`, the words, or the conversation.
- The adapter returns a verdict of `yes` or `no`, plus whatever else the judge provides (a rationale from chat models; confidence and probabilities from Jev).
- Chat-model judges use the prompt in 7.2; Jev uses the question in 7.3.
- If the judge's reply can't be parsed into a verdict, retry the judge up to 2 more times. If it still fails, or the provider errors per 6.8, record `connectionCorrect: null` and `judge.status: "error"` with the details, and **continue the game**. A judge failure never ends the game or affects the player.
- Judge calls may run concurrently with the player's next attempt, but the game is not complete until every judge call has finished, and the log must record them against the correct guess.

For `one_away` and `incorrect` guesses, the judge is not called; record `connectionCorrect: null` and `judge: null`.

### 6.8 Provider errors and timeouts
These are failures to get any reply (network error, timeout, HTTP 429/5xx, provider exception), not bad replies.
- Retry up to 3 times with exponential backoff (e.g. 2s, 4s, 8s; honour `Retry-After` when present).
- For the **player**: if retries are exhausted, end the game with status `error`. This never counts as a mistake or a rejected reply.
- For the **judge**: see 6.7.
- Authentication errors (401/403) and invalid-request errors (400, model not found) are not retried.

### 6.9 Cancellation
A running game can be cancelled. Abort in-flight requests (via `AbortSignal`), set status `cancelled`, and write the log with everything recorded so far.

### 6.10 Game statuses
`pending` → `running` → one of `won`, `lost`, `error`, `cancelled`, `interrupted`.

---

## 7. Prompts

### 7.1 Player
- System prompt: the full contents of `prompts/player_guide.md`, unchanged.
- Messages: as described in 6.4. Each `user` message is `JSON.stringify(state, null, 2)` of the state in 6.4.
- Record a SHA-256 hash of the guide text in each game log so results can be tied to the guide version used.

### 7.2 Judge (chat models)
For chat-model judges, the system prompt is `prompts/judge_system.md` and the single user message is `{"official_category": "<group category>", "proposed_connection": "<player's connection>"}`. Parse the reply like 6.5 step 1, then validate `{"verdict": "yes" | "no", "rationale": string}` (verdict case-insensitive).

Create `prompts/judge_system.md` with this content (the user may edit it later; record its hash in the log too):

```
You are the judge for an evaluation of AI models playing the word game Connections.

In Connections, 16 words are split into four groups of four, and each group has an official category. A player has found one group's four words and stated what it thinks connects them. Your job is to decide whether the player's stated connection captures the same idea as the official category.

You will receive JSON:
{"official_category": "...", "proposed_connection": "..."}

Answer "yes" if the proposed connection identifies the same link as the official category, even if the wording is different, uses synonyms, or is somewhat more or less detailed.
- Official "___FLY", proposed "Words that come before 'fly'" -> yes
- Official "Synonyms for steal", proposed "Ways to say 'take without paying'" -> yes

Answer "no" if the proposed connection:
- names a different link,
- is too vague to show the player understood the specific link (official "Hidden body parts", proposed "Wordplay" -> no; official "___FLY", proposed "Insects" -> no), or
- offers several alternative connections instead of committing to one.

Reply with only a JSON object and nothing else:
{"verdict": "yes" or "no", "rationale": "one short sentence"}
```

### 7.3 Judge (Jev)
Jev takes a `state` and typed questions instead of a prompt. The judge uses one **Choice** question with the options `yes` and `no`. Create `prompts/judge_jev.json` with this content (the user may edit it; record its hash in the log):

```json
{
  "questionId": "verdict",
  "type": "choice",
  "instructions": "In the word game Connections, a player found a group of four words and stated what connects them. Decide whether the player's proposed connection captures the same idea as the group's official category. Different wording, synonyms, or a bit more or less detail are fine. A connection that names a different link, is too vague to show the player understood the specific link, or offers several alternatives does not match.",
  "criteria": {
    "yes": "The proposed connection identifies the same link as the official category (e.g. official '___FLY', proposed 'Words that come before fly').",
    "no": "The proposed connection names a different link, is too vague (e.g. official '___FLY', proposed 'Insects'; official 'Hidden body parts', proposed 'Wordplay'), or hedges between several options."
  }
}
```

The `state` sent to Jev is plain text:

```
Official category: <group category>
Proposed connection: <player's connection>
```

Jev returns no rationale; record `rationale: null`, plus its `confidence` and `probabilities`.

---

## 8. Model Adapters

### 8.1 Interface

```ts
interface ChatRequest {
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
  signal?: AbortSignal;
}

interface ChatResponse {
  text: string;                      // the model's text output
  usage?: { inputTokens?: number; outputTokens?: number };
  latencyMs: number;
  raw: unknown;                      // provider response body, for the log
}

interface ChatAdapter {
  complete(req: ChatRequest): Promise<ChatResponse>;
}

function createAdapter(profile: ResolvedModelProfile): ChatAdapter;
```

Adapters apply the profile's `model`, `temperature` (only if set), `maxOutputTokens`, `timeoutMs`, and merge `extraParams` into the request body. Errors must be thrown as a typed `ProviderError` with `kind: "timeout" | "rate_limit" | "server" | "auth" | "bad_request" | "network" | "unknown"`, the HTTP status if any, and a message, so 6.8 can decide whether to retry.

### 8.2 Providers
| Provider | API |
|---|---|
| `openai` | OpenAI API (Chat Completions or Responses; pick one and document it). |
| `anthropic` | Anthropic Messages API; `system` goes in the top-level system field. |
| `google` | Gemini API via `@google/genai`; `system` as the system instruction. |
| `openai_compatible` | OpenAI Chat Completions format at `baseUrl` (covers local servers such as Ollama, vLLM, LM Studio, and hosted compatible APIs). API key optional. |
| `mock` | No network. For tests and demos (8.3). |
| `typesafe` | Jev. Not a chat API, so it has no `ChatAdapter`; it is a `JudgeAdapter` only (8.4, 8.5). |

For reasoning models, take the final text output only; if the provider returns separate reasoning content, store it in `raw` but don't include it in `text`.

### 8.3 Mock adapter
`mock` profiles take a `script` in `extraParams`:
- `{"mode": "scripted", "responses": ["<reply 1>", "<reply 2>", ...]}` returns the replies in order (errors if exhausted).
- `{"mode": "solver", "puzzle": <puzzle>}` reads `remaining_tiles` from the last user message and returns a correct guess for an unsolved group, with that group's category as the connection (for end-to-end demos).
- `{"mode": "judge", "verdict": "yes"}` returns a fixed judge verdict in the chat-judge JSON format.

Seed the database on first run with one example puzzle (section 4.1) and two mock profiles ("Mock solver" and "Mock judge") so the app can run a full game with no API keys.

### 8.4 Judge adapter

```ts
interface JudgeInput {
  officialCategory: string;
  proposedConnection: string;
  signal?: AbortSignal;
}

interface JudgeResult {
  verdict: "yes" | "no";
  rationale: string | null;
  confidence: number | null;                       // Jev only
  probabilities: Record<string, number> | null;    // Jev only
  requestSent: unknown;                            // exactly what was sent, for the log
  rawResponse: string;                             // response text/body as a string
  raw: unknown;
  usage?: { inputTokens?: number; outputTokens?: number };
  latencyMs: number;
}

interface JudgeAdapter {
  judge(input: JudgeInput): Promise<JudgeResult>;  // throws JudgeParseError or ProviderError
}

function createJudgeAdapter(profile: ResolvedModelProfile): JudgeAdapter;
```

- **`ChatJudge`** wraps any `ChatAdapter` and implements 7.2.
- **`TypeSafeJudge`** implements 7.3 against the Jev API (8.5).
- `createJudgeAdapter` picks `TypeSafeJudge` for `typesafe` profiles and `ChatJudge` for everything else.
- A reply that can't be turned into a verdict throws `JudgeParseError` (retried per 6.7). Transport failures throw `ProviderError` (handled per 6.8).

### 8.5 TypeSafe (Jev) API
Based on the TypeSafe quickstart. Use plain `fetch` (the `@typesafe-ai/sdk` package is an allowed alternative).

- **Request:** `POST {baseUrl}/v1/systemone` with headers `Authorization: Bearer <apiKey>` and `Content-Type: application/json`. The key may also come from the `TYPESAFE_API_KEY` environment variable via `apiKeyEnv`.
- **Body:**

```json
{
  "model": "jev-latest",
  "state": "Official category: ___FLY\nProposed connection: Words before fly",
  "questions": {
    "verdict": {
      "type": "choice",
      "instructions": "<instructions from prompts/judge_jev.json>",
      "criteria": { "yes": "<...>", "no": "<...>" }
    }
  }
}
```

- **Response** (example):

```json
{
  "model": "jev-1.13.0",
  "answers": {
    "verdict": {
      "type": "choice",
      "choice": "yes",
      "confidence": 0.97,
      "probabilities": { "yes": 0.97, "no": 0.03 }
    }
  },
  "usage": { "input_tokens": 180, "output_tokens": 5 }
}
```

- Map `answers.verdict.choice` to `verdict`, and copy `confidence` and `probabilities`. Map `usage.input_tokens` / `output_tokens` to `usage`. Record the reported `model` version (e.g. `jev-1.13.0`) in the log as `judge.modelVersion`.
- A missing `answers.verdict`, or a `choice` other than `yes` / `no`, throws `JudgeParseError`.
- Merge the profile's `extraParams` into the request body.
- Map HTTP errors to `ProviderError` as in 8.1.

---

## 9. Persistence (SQLite)

Use Drizzle migrations. Store JSON as TEXT columns validated by Zod on read. Timestamps are ISO 8601 UTC strings.

| Table | Key columns |
|---|---|
| `model_profiles` | `id`, `name` (unique), `provider`, `model`, `base_url`, `api_key_encrypted`, `api_key_env`, `temperature`, `max_output_tokens`, `timeout_ms`, `extra_params` (JSON), `created_at`, `updated_at` |
| `puzzles` | `id`, `name`, `source`, `data` (JSON, the validated puzzle), `created_at` |
| `games` | `id`, `status`, `puzzle_id`, `player_profile_id`, `judge_profile_id`, `config` (JSON), `puzzle_snapshot` (JSON), `player_profile_snapshot` (JSON, no key), `judge_profile_snapshot` (JSON, no key), `seed`, `initial_board` (JSON), `summary` (JSON, null until finished), `error` (JSON), `started_at`, `ended_at`, `created_at` |
| `game_events` | `id`, `game_id`, `seq` (per game, starting at 1), `type`, `payload` (JSON), `created_at` |

`game_events` is append-only and written as the game runs (via `onEvent`), so the UI can show progress live and a crash leaves a partial record. Event types at minimum: `game_started`, `attempt_started`, `attempt_completed` (raw reply, parse result, outcome), `guess_scored`, `penalty`, `judge_completed`, `game_finished`, `game_error`, `game_cancelled`.

The full game log (section 11) is assembled from `games` + `game_events`. Puzzles referenced by games may not be deleted (return 409); profiles may be deleted, since games keep snapshots.

---

## 10. HTTP API

All endpoints are under `/api`, accept and return JSON, and validate bodies with Zod. Errors return `{"error": {"code": "...", "message": "...", "details": ...}}` with an appropriate status (400 validation, 404 not found, 409 conflict, 500 internal).

### Model profiles
| Method & path | Purpose |
|---|---|
| `GET /api/models` | List profiles. API keys are never returned; return `apiKeySet: true/false` and a masked hint (last 4 chars). |
| `POST /api/models` | Create. |
| `GET /api/models/:id` | Get one. |
| `PUT /api/models/:id` | Update. Omitting `apiKey` keeps the existing key; `"apiKey": null` clears it. |
| `DELETE /api/models/:id` | Delete. |
| `POST /api/models/:id/test` | Connection test (5.2). |

### Puzzles
| Method & path | Purpose |
|---|---|
| `GET /api/puzzles` | List (id, name, source, created_at). |
| `POST /api/puzzles` | Create from one puzzle or an array. Returns per-puzzle result with validation errors and warnings. |
| `POST /api/puzzles/validate` | Validate without saving. |
| `GET /api/puzzles/:id` | Get full puzzle. |
| `DELETE /api/puzzles/:id` | Delete (409 if used by a game). |

### Games
| Method & path | Purpose |
|---|---|
| `POST /api/games` | Start a game with the config in 6.1. Returns `202` with `{ "gameId": "...", "status": "running" }`. With `?wait=true`, run to completion and return `200` with the full game log (for programmatic use). |
| `GET /api/games` | List games, newest first, with id, status, puzzle name, player and judge profile names, summary, timestamps. Supports `?status=` and `?limit=&offset=`. |
| `GET /api/games/:id` | Current game view: config, status, current board, solved groups, mistakes, and the turns so far. Used by the UI for live updates. |
| `GET /api/games/:id/events?after=<seq>` | Events after a sequence number (for incremental polling). |
| `GET /api/games/:id/log` | The full game log JSON (section 11). Sets `Content-Disposition: attachment; filename="game-<id>.json"` when `?download=1`. Available for running games (partial) and finished ones. |
| `POST /api/games/:id/cancel` | Cancel a running game. |

---

## 11. Game Log (JSON)

This is the main output of the application. It must be complete enough that a separate analysis project needs nothing else. Never include API keys.

```json
{
  "schemaVersion": 1,
  "gameId": "uuid",
  "status": "won",
  "startedAt": "2026-11-26T15:00:00.000Z",
  "endedAt": "2026-11-26T15:02:10.000Z",
  "durationMs": 130000,
  "config": { "maxMistakes": 10, "maxInvalidRetries": 2, "conversationMode": "history", "seed": 123456789 },
  "prompts": {
    "playerGuideSha256": "...",
    "judgePromptFile": "judge_jev.json",
    "judgePromptSha256": "..."
  },
  "playerModel": { "profileId": "...", "name": "...", "provider": "openai", "model": "...", "baseUrl": null, "temperature": 0, "maxOutputTokens": 2000, "extraParams": {} },
  "judgeModel":  { "profileId": "...", "name": "...", "provider": "...", "model": "...", "baseUrl": null, "temperature": 0, "maxOutputTokens": 2000, "extraParams": {} },
  "puzzle": { "id": "...", "name": "...", "source": "...", "groups": [ "..." ] },
  "initialBoard": ["PIKE", "MAP", "..."],
  "turns": [
    {
      "turn": 1,
      "attempts": [
        {
          "attempt": 1,
          "startedAt": "...",
          "stateSent": { "...": "the JSON state in this attempt's user message (6.4)" },
          "messagesInRequest": 3,
          "rawResponse": "the player's full text reply",
          "parsed": { "words": ["..."], "connection": "...", "word_links": {}, "confidence": 0.8, "reasoning": "..." },
          "outcome": "invalid",
          "error": "\"HORSES\" is not on the board.",
          "warnings": [],
          "latencyMs": 3200,
          "usage": { "inputTokens": 2400, "outputTokens": 180 }
        }
      ],
      "guess": {
        "words": ["FIRE", "BUTTER", "DRAGON", "HORSE"],
        "connection": "___fly",
        "word_links": { "FIRE": "firefly", "BUTTER": "butterfly", "DRAGON": "dragonfly", "HORSE": "horsefly" },
        "confidence": 0.9,
        "reasoning": "...",
        "result": "correct",
        "matchedGroup": { "category": "___FLY", "level": 3, "color": "purple" },
        "setCorrect": true,
        "connectionCorrect": true,
        "judge": {
          "status": "ok",
          "requestSent": { "model": "jev-latest", "state": "Official category: ___FLY\nProposed connection: ___fly", "questions": { "...": "..." } },
          "modelVersion": "jev-1.13.0",
          "verdict": "yes",
          "rationale": null,
          "confidence": 0.97,
          "probabilities": { "yes": 0.97, "no": 0.03 },
          "rawResponse": "...",
          "attempts": 1,
          "latencyMs": 900,
          "usage": { "inputTokens": 180, "outputTokens": 5 }
        }
      },
      "penalty": null,
      "mistakesAfterTurn": 0
    }
  ],
  "conversation": [
    { "role": "user", "content": "{ ...state for attempt 1... }" },
    { "role": "assistant", "content": "{ ...player reply 1... }" }
  ],
  "result": {
    "solvedGroupsInOrder": ["Things with keys", "___BALL", "___FLY", "Types of fish"],
    "unsolvedGroups": []
  },
  "summary": {
    "groupsSolved": 4,
    "mistakesMade": 0,
    "scoredGuesses": 4,
    "correctSets": 4,
    "oneAwayGuesses": 0,
    "incorrectGuesses": 0,
    "connectionsJudged": 4,
    "connectionsCorrect": 3,
    "judgeErrors": 0,
    "rejectedReplies": 1,
    "invalidReplies": 1,
    "alreadyGuessedReplies": 0,
    "penalties": 0,
    "playerAttempts": 5,
    "playerTokens": { "input": 12000, "output": 900 },
    "judgeTokens": { "input": 1200, "output": 120 }
  },
  "error": null
}
```

Rules:
- A turn has `guess` (a scored guess) or `penalty` (`{"reason": "retries_exhausted", "lastOutcome": "invalid" | "already_guessed"}`), never both.
- For `one_away` / `incorrect` guesses: `setCorrect: false`, `matchedGroup: null`, `connectionCorrect: null`, `judge: null`.
- If parsing failed completely, `parsed` is `null` and `rawResponse` still holds the text.
- `conversation` is the full player conversation (excluding the system prompt, which is identified by its hash), stored once at the end rather than repeated per attempt. `messagesInRequest` on each attempt records how many messages that request contained.
- For chat-model judges, `judge.requestSent` is the system-prompt hash plus the user message, `rationale` is filled in, and `confidence`, `probabilities`, and `modelVersion` are `null`.
- `error` holds `{kind, message, providerStatus}` for `error` status games, else `null`.
- `summary` is computed when the game ends (including `lost`, `error`, `cancelled`); for a running game, `GET /log` computes it from the turns so far.

---

## 12. Security
- API keys stored in the DB are encrypted with AES-256-GCM using a key from the `APP_ENCRYPTION_KEY` environment variable (32 bytes, base64). If the variable is missing, the app refuses to save `apiKey` values (but `apiKeyEnv` and `mock` profiles still work) and shows a clear message.
- API keys never appear in API responses, logs, game snapshots, events, error messages, or the browser.
- Model calls are made only from the server.
- Provide `.env.example` listing `APP_ENCRYPTION_KEY`, `DATABASE_PATH` (default `./data/app.db`), `DEFAULT_MAX_MISTAKES`, `DEFAULT_MAX_INVALID_RETRIES`, and `TYPESAFE_API_KEY` (optional, for Jev profiles using `apiKeyEnv`).
- The app binds to localhost by default; document that it has no authentication.

---

## 13. User Interface

Simple, clean, functional. No design polish required beyond being readable and usable.

| Page | Contents |
|---|---|
| **Home** `/` | Button to start a new game; list of the 10 most recent games (status, puzzle, player, judge, groups solved, mistakes, connections correct). |
| **Models** `/models` | Table of profiles. Create/edit form with provider-specific fields (baseUrl shown for `openai_compatible`), password-type key field showing only "key set" after save, a **Test** button showing the result, delete with confirmation. |
| **Puzzles** `/puzzles` | List. "Add puzzle" with a JSON text area and a file upload (`.json`), a **Validate** button showing errors and warnings inline, and Save. Puzzle detail view showing the four groups in their colors. |
| **New game** `/games/new` | Choose a puzzle (or paste one inline), the player profile (chat models only), the judge profile (any, including Jev), max mistakes (default 10), max invalid retries (default 2), conversation mode (default "history"), optional seed. Start redirects to the game view. |
| **Game view** `/games/[id]` | See below. |
| **Games** `/games` | Full history with status filter and pagination. |

**Game view:**
- Header: status badge, puzzle name, player and judge names, seed, max mistakes, start time and duration.
- Board: solved groups as colored bars (category + words) in solve order; remaining tiles as a 4-column grid in board order; mistakes shown as "used / max".
- Play-by-play, one card per turn, newest at the bottom: the four words, the connection, result badge (`correct` / `one away` / `incorrect` / `penalty`), judge verdict badge for correct guesses (`connection accepted` / `rejected` / `judge error`) with rationale, confidence, and reasoning. Expandable section per attempt with the raw reply, parse errors, latency, and tokens. Rejected attempts appear inside their turn.
- When finished: the full answer grid (all four groups, solved or not) and the summary numbers.
- Live updates while running by polling `GET /api/games/:id/events?after=` every ~1.5 seconds; stop when the game ends.
- Buttons: **Download JSON log**, **Cancel** (while running), **Run again** (prefills New game with the same settings and seed).

---

## 14. Testing

Write Vitest tests for the engine using the mock adapter. Required cases:
1. Perfect game: 4 correct guesses, status `won`, 0 mistakes, judge called 4 times (including the last group).
2. Loss: player keeps guessing wrong; game ends exactly when `mistakesMade == maxMistakes` with no further calls; works with a non-default `maxMistakes` (e.g. 3).
3. `one_away` detected when 3 of 4 match an unsolved group; `incorrect` when at most 2 do.
4. Repeated wrong guess (in a different word order and letter case) is rejected as `already_guessed`, doesn't count as a mistake, and is not added to `previous_guesses`.
5. Invalid replies: non-JSON, fenced JSON (accepted), 3 words, unknown word, duplicate word, word from a solved group, missing `connection`, `word_links` keys not matching `words`. Each gives a specific `last_error`.
6. Retry exhaustion: with `maxInvalidRetries = 2`, three rejected replies in one turn produce one penalty mistake; retries reset next turn; with `maxInvalidRetries = 0`, the first rejection is a penalty.
7. Missing `confidence` or `reasoning` produces a warning, not a rejection.
7a. Truncation: an unparsable reply flagged as truncated is recorded as `truncated`, costs no mistake or retry, and three in one turn end the game with status `error`.
8. Judge: `yes` → `connectionCorrect: true`; `no` → `false`; unparsable 3 times → `null` with `judge.status: "error"` and the game continues.
9. Judge request contains only the official category and the player's connection, for both the chat judge and the Jev judge.
10. Conversation: in `history` mode, the Nth player request contains all earlier user/assistant messages in order, including rejected replies, and never any judge output; in `stateless` mode it contains exactly one user message.
11. Jev adapter (mocked HTTP): request goes to `/v1/systemone` with the Bearer header and the body in 8.5; `choice` maps to the verdict; confidence, probabilities, usage, and model version are captured; an unexpected `choice` throws `JudgeParseError`.
12. A `typesafe` profile is rejected as the player.
13. Player provider error after retries → status `error`, no mistake recorded.
14. Same puzzle + seed → same initial board; different seeds → (almost always) different boards.
15. Puzzle validation: all rules in 4.2, including duplicates that differ only by case or spacing.
16. Log: matches the schema in section 11 (validate with a Zod schema), contains no API key.
17. Cancellation produces status `cancelled` and a partial log.

Also test adapters against mocked HTTP responses (request shape, error mapping to `ProviderError.kind`).

---

## 15. Acceptance Criteria

The project is complete when:
- `npm install && npm run dev` starts the app with a seeded example puzzle and mock profiles, and a full game can be played end to end in the UI without any API keys.
- A real provider profile (any of the four chat providers) can be created, tested, and used as player or judge.
- A Jev (`typesafe`) profile can be created, tested, and used as the judge.
- `POST /api/games?wait=true` runs a game programmatically and returns a log matching section 11.
- Every rule in section 6 behaves as specified and all tests in section 14 pass (`npm test`).
- The game view updates live and shows rejected attempts, penalties, and judge verdicts.
- Downloaded logs contain the setup, puzzle, every attempt with raw replies, every judge decision, and the summary, and no secrets.
- `README.md` explains setup, environment variables, how to add a model profile, the puzzle format, the API, and how to run tests.

---

## 16. Decisions Made and Assumptions

These were settled with the project owner or chosen as defaults. Keep them unless told otherwise.

- The game ends on **wrong guesses only**: `maxMistakes`, default 10, configurable per game.
- Rejected replies get feedback and up to `maxInvalidRetries` (default 2) retries per turn; one more rejection counts as a mistake.
- Repeating a previous scored guess is treated as a rejected reply (`already_guessed`).
- Only the player's `connection` is sent to the judge, and only for correct sets. The player is never told the verdict.
- The player uses chat adapters: OpenAI, Anthropic, Google, OpenAI-compatible, and mock. The judge can be any of these or Jev (TypeSafe), which has its own judge-only adapter. The user will fix the Jev integration if the generated code doesn't work with it.
- One game per run. No batch runs, comparison, or statistics; the JSON logs are the output and analysis is a separate project.
- The player plays the whole game as one conversation and remembers its own earlier guesses, reasoning, and mistakes, like a human player. A stateless mode exists only as an experimental option.
- Local, single-user, no authentication.
