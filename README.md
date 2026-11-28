# Connections Eval

A local tool that has an AI model (the **player**) play the NYT *Connections* puzzle, scores every guess, asks a second model (the **judge**) whether the player's stated connection for each correct group matches the official category, and records a complete JSON log of every game.

It is a single-user tool for producing evaluation data. Comparing models and analysing logs is out of scope; the logs are built to contain everything that analysis needs.

> **No authentication.** The server binds to `127.0.0.1` and has no login. Don't expose it to a network.

## Setup

Requires Node.js 20.9 or later.

```bash
npm install
cp .env.example .env          # optional, see below
npm run dev                   # http://127.0.0.1:3000
```

The first start creates `data/app.db`, runs the migrations, and seeds an example puzzle plus two mock profiles ("Mock solver" and "Mock judge"). You can play a full game straight away with no API keys: open **New game** and click **Start game**.

For a production build: `npm run build && npm start`.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `APP_ENCRYPTION_KEY` | unset | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts stored API keys with AES-256-GCM. If unset, the app won't save `apiKey` values, but `apiKeyEnv` and mock profiles still work. |
| `DATABASE_PATH` | `./data/app.db` | SQLite file. |
| `DEFAULT_MAX_MISTAKES` | `10` | Default `maxMistakes` for new games. |
| `DEFAULT_MAX_INVALID_RETRIES` | `2` | Default `maxInvalidRetries` for new games. |
| `TYPESAFE_API_KEY` | unset | Optional. Jev key for `typesafe` profiles that use `apiKeyEnv: "TYPESAFE_API_KEY"`. |

Any other variable name can hold a provider key and be referenced with a profile's `apiKeyEnv` (for example `OPENAI_API_KEY`). Restart the server after changing `.env`.

## Adding a model profile

Go to **Models → Add profile**, or `POST /api/models`:

```json
{
  "name": "GPT test - temp 0",
  "provider": "openai",
  "model": "gpt-5",
  "apiKeyEnv": "OPENAI_API_KEY",
  "temperature": 0,
  "maxOutputTokens": 16000,
  "timeoutMs": 300000,
  "extraParams": { "reasoning_effort": "low" }
}
```

| Provider | API used | Notes |
|---|---|---|
| `openai` | Chat Completions, `POST {baseUrl or https://api.openai.com/v1}/chat/completions` | Sends `max_completion_tokens`. |
| `anthropic` | Messages API via `@anthropic-ai/sdk` | `system` goes in the top-level field. **Leave temperature empty.** The SDK uses API version `2026-10-21`, which rejects `temperature` on every model. |
| `google` | Gemini `generateContent` REST endpoint (`x-goog-api-key`) | `system` goes in as `systemInstruction`. |
| `openai_compatible` | Chat Completions at `baseUrl` (Ollama, vLLM, LM Studio, hosted compatible APIs) | `baseUrl` required (e.g. `http://localhost:11434/v1`). Key optional. Sends `max_tokens`. |
| `typesafe` | Jev, `POST {baseUrl}/v1/systemone` | **Judge only.** `model` defaults to `jev-latest`, `baseUrl` to `https://api.typesafe.ai`. Temperature and max tokens are ignored. |
| `google_decision` | Gemini Decision, `POST {baseUrl}/decisions` (`x-goog-api-key`) | **Judge only.** `model` defaults to `gemini-decision-1`, `baseUrl` to `https://generativelanguage.googleapis.com/v1beta`. |
| `openai_decision` | OpenAI Decisions, `POST {baseUrl}/decisions` (Bearer) | **Judge only.** `model` defaults to `gpt-6-luna`, `baseUrl` to `https://api.openai.com/v1`. |
| `decision_custom` | Any decision-style API, described by a JSON spec | **Judge only.** See "Decision models" below. |
| `mock` | No network | For tests and demos (below). |

### Decision models

Jev, Gemini Decision and OpenAI Decisions are not chat models: they take shared evidence plus a typed question and return probabilities. They are all judged through one generic adapter (`src/adapters/decision/`), driven by a declarative JSON spec per provider. The question itself (instructions plus `yes`/`no` criteria) lives in `prompts/judge_decision.json` and is shared by every decision provider; each spec reshapes it (for example OpenAI's `choices` array) for its API.

To add another provider with no code, create a `decision_custom` profile. Its spec goes in `extraParams.decisionSpec` (the Models page has a JSON editor with a "Start from preset" menu):

```json
{
  "url": "{baseUrl}/v1/systemone",
  "auth": { "header": "Authorization", "prefix": "Bearer " },
  "body": {
    "model": "$model",
    "state": "$evidence",
    "questions": { "$questionId": { "type": "choice", "instructions": "$instructions", "criteria": "$criteria" } }
  },
  "response": {
    "choice": "answers.{questionId}.choice",
    "confidence": "answers.{questionId}.confidence",
    "probabilities": "answers.{questionId}.probabilities",
    "probabilitiesFormat": "record",
    "model": "model",
    "inputTokens": "usage.input_tokens",
    "outputTokens": "usage.output_tokens"
  }
}
```

- In `url`, `{baseUrl}` and `{model}` are interpolated. A body string that is exactly `$model`, `$evidence`, `$questionId`, `$instructions`, `$criteria` (a `{value: description}` map) or `$choices` (a `[{value, description}]` array) is replaced by that value; `$questionId` also works as a key.
- Response paths use dots, `{questionId}`, and array selectors such as `answers[name={questionId}].choice`. `choice` must resolve to `yes` or `no`. `probabilitiesFormat` is `record` or `valueProbabilityArray`. An optional `answer` path lets a `type: "refusal"` answer be reported clearly.
- Other `extraParams` are still deep-merged into the request body; `decisionSpec` itself is not sent.
- The presets live in `src/adapters/decision/presets.ts` and are the best examples.

- Supply either `apiKey` (stored encrypted; needs `APP_ENCRYPTION_KEY`) or `apiKeyEnv` (the name of an environment variable). API responses never include keys, only `apiKeySet` and a hint showing the last 4 characters.
- `temperature: null` (or omitted) means the field isn't sent.
- `extraParams` is deep-merged into the provider request body, for provider-specific options like reasoning effort or thinking settings.
- Use **Test** (`POST /api/models/:id/test`) to check a profile. Chat models get "Reply with the word OK."; decision models (Jev, Gemini, OpenAI, custom) get a one-question request.
- Any chat profile can be a player or a judge. Deleting a profile doesn't affect past games, which keep snapshots.
- For reasoning models, only the final text becomes the reply. Separate reasoning content (OpenAI-compatible `reasoning_content`, Anthropic thinking blocks, Gemini thought parts) is kept in the attempt's `raw` field.

### Mock profiles

Mock profiles take a script in `extraParams.script`:

- `{"mode": "solver"}` returns a correct guess for an unsolved group, with the group's category as the connection. It reads the board from the last user message. If the script has no `puzzle`, the game's puzzle is supplied automatically.
- `{"mode": "scripted", "responses": ["<reply 1>", "..."]}` returns the replies in order and errors once they run out. An entry can be `{"error": {"kind": "server", "status": 503}}` to simulate a provider error.
- `{"mode": "judge", "verdict": "yes"}` returns a fixed chat-judge verdict.
- Any mode accepts `"delayMs": 700` to simulate latency. The seeded "Mock solver" uses this so you can watch a game update live.

## Puzzle format

```json
{
  "id": "example-001",
  "name": "Example puzzle",
  "source": "Hand-written test puzzle",
  "groups": [
    { "category": "Types of fish",    "level": 0, "words": ["BASS", "SOLE", "PIKE", "PERCH"] },
    { "category": "Things with keys", "level": 1, "words": ["PIANO", "MAP", "LOCK", "KEYBOARD"] },
    { "category": "___BALL",          "level": 2, "words": ["FOOT", "BASKET", "SNOW", "EYE"] },
    { "category": "___FLY",           "level": 3, "words": ["FIRE", "BUTTER", "DRAGON", "HORSE"] }
  ]
}
```

- `groups` is required: exactly 4 groups, each with a non-empty `category` and exactly 4 non-empty `words`.
- `id` is optional (a UUID is generated); `name` and `source` are optional.
- `level` is optional, an integer 0–3 (0 yellow, 1 green, 2 blue, 3 purple). Duplicate levels are allowed but produce a warning.
- All 16 words must be unique after normalisation (trim, collapse whitespace, Unicode NFC, uppercase). The player sees, and must send back, the trimmed display form.

Add puzzles on the **Puzzles** page (paste JSON or upload a `.json` file) or with `POST /api/puzzles`, which also accepts an array. To fix a stored puzzle, open it and click **Edit**, or `PUT /api/puzzles/:id`. `examples/puzzles.json` is a sample file to upload.

### Adding a new puzzle from pasted text

[prompts/puzzle_converter.md](prompts/puzzle_converter.md) is a prompt that turns the usual written answers for an NYT Connections puzzle into the JSON above. For example, it converts this:

```
The answers for NYT Connections puzzle No. 1265 (Friday, November 27, 2026) are:
• Touch lightly: BRUSH, GRAZE, KISS, SKIM
• Female animals: LEOPARDESS, PEAHEN, QUEEN, VIXEN
• Endings in parts of the foot: CAMISOLE, MISTLETOE, MONARCH, PINWHEEL
• Associated with the color purple: ALICE WALKER, FLOWERY LANGUAGE, PRINCE, ROYALTY
```

1. Copy the whole contents of `prompts/puzzle_converter.md` into any chat model.
2. Replace the `<paste text here>` line at the bottom with the puzzle text.
3. Send it. The model replies with only the JSON (or one line starting with `ERROR:` if the text doesn't have 4 groups of 4 unique words).
4. Open **Puzzles**, click **Add puzzle**, and paste the JSON. Click **Validate** to check it without saving. Fix any errors, then click **Save**. You can also send it with `POST /api/puzzles` or `POST /api/puzzles/validate`.
5. The puzzle now appears in the **New game** form.

What the prompt does:

- Groups are given levels in the order they appear: 1st is 0 (yellow), 2nd is 1 (green), 3rd is 2 (blue), 4th is 3 (purple). That is the NYT's usual order, from easiest to hardest.
- The `id` is `nyt-connections-<number>`, for example `nyt-connections-1265`. A puzzle with an id that is already stored is rejected, so re-adding the same puzzle fails safely.
- Category names and words are copied exactly, with no rewording.
- To add several puzzles at once, include them all in the input and ask for a JSON array. The API accepts arrays.

Always read the JSON before saving. The validator checks the shape and that the words are unique, but it can't tell whether the model copied a word wrong.

## Game rules (summary)

- The board is the 16 tiles shuffled with a seeded PRNG (mulberry32 + Fisher–Yates). The same puzzle and seed always give the same board. Solved tiles are removed and the board is never reshuffled.
- Each turn ends with one scored guess (`correct`, `one_away`, or `incorrect`) or one penalty. A reply that is `invalid` or repeats a previous scored set (`already_guessed`) is rejected and the player gets feedback. After `maxInvalidRetries` rejections in a turn, the next rejection counts as a mistake.
- The game ends as soon as all four groups are solved (`won`) or mistakes reach `maxMistakes` (`lost`). The last group must still be submitted and is judged like the others.
- For each correct guess, the judge receives only the official category and the player's `connection`. The player never sees the verdict.
- By default (`history` mode) the whole game is one conversation: the system prompt is `prompts/player_guide.md`, and the messages alternate between the state JSON and the player's raw replies. `stateless` mode sends only the current state each time.
- After a `won` or `lost` game the player gets one debrief message (guide section 11) and replies with `how_solved` (one to three sentences on how it really solved the puzzle, stating whether it searched the web or used any outside source) and `used_web_search` (true/false). This is self-reported and never changes the result. A valid debrief appears as `summary.howSolved` (`{description, usedWebSearch}`) and on the game page. Invalid replies get the usual `maxInvalidRetries` retries; if the debrief still fails, or a provider error hits, `summary.howSolved` is `null` and the game result stands. Games that end in `error` or `cancelled` have no debrief.
- Provider failures are retried 3 times with backoff (2 s, 4 s, 8 s, honouring `Retry-After`). Auth and invalid-request errors aren't retried. If the player still fails, the game ends with status `error`. If the judge fails, that guess is recorded with `judge.status: "error"` and the game carries on.

## HTTP API

All endpoints are under `/api` and use JSON. Errors look like `{"error": {"code", "message", "details"}}` with status 400 / 404 / 409 / 500.

| Method & path | Purpose |
|---|---|
| `GET /api/models` | List profiles (no keys). Also returns `encryptionAvailable`. |
| `POST /api/models` | Create a profile. |
| `GET/PUT/DELETE /api/models/:id` | Get / update / delete. On `PUT`, omitting `apiKey` keeps the stored key and `"apiKey": null` clears it. |
| `POST /api/models/:id/test` | Connection test: `{ok, latencyMs, reply, error}`. |
| `GET /api/puzzles` | List puzzles. |
| `POST /api/puzzles` | Create from one puzzle or an array. Returns per-puzzle `results` with `errors` and `warnings`. |
| `POST /api/puzzles/validate` | Validate without saving. |
| `GET/PUT/DELETE /api/puzzles/:id` | Get / replace / delete. `PUT` takes a full puzzle body; a different `id` in the body renames the puzzle (409 if taken) and re-points its games. Past games keep their own snapshot. Delete returns 409 if any game uses the puzzle. |
| `POST /api/games` | Start a game (config below). Returns `202 {"gameId", "status": "running"}`. With `?wait=true`, runs to completion and returns `200` with the full log. |
| `GET /api/games` | List games, newest first. Supports `?status=`, `?limit=` (default 20, max 200), and `?offset=`. |
| `DELETE /api/games/:id` | Delete a finished game and its events. Returns 409 if the game is still running (cancel it first). |
| `GET /api/games/:id` | Live view: config, status, board, solved groups, mistakes, turns, and summary. The answers appear only once the game has finished. |
| `GET /api/games/:id/events?after=<seq>` | Events after a sequence number, for polling. |
| `GET /api/games/:id/log` | Full game log. `?download=1` adds `Content-Disposition: attachment`. Works for running games (partial log). |
| `POST /api/games/:id/cancel` | Cancel a running game. |

Game config:

```json
{
  "puzzleId": "example-001",
  "playerProfileId": "<uuid>",
  "judgeProfileId": "<uuid>",
  "maxMistakes": 10,
  "maxInvalidRetries": 2,
  "conversationMode": "history",
  "seed": 123456789
}
```

Give exactly one of `puzzleId` or `puzzle` (an inline puzzle object, which is validated and stored first). `seed` is optional, a 32-bit unsigned integer; if omitted, one is generated and recorded. A `typesafe` profile as `playerProfileId` gets a 400.

Example run from a script:

```bash
curl -s -X POST 'http://127.0.0.1:3000/api/games?wait=true' \
  -H 'content-type: application/json' \
  -d '{"puzzleId":"example-001","playerProfileId":"<id>","judgeProfileId":"<id>"}' > game.json
```

### Game log

The log (`schemaVersion: 1`) follows section 11 of the requirements. It holds the config, prompt hashes, profile snapshots (never keys), the puzzle, the initial board, every turn with every attempt (the state sent, the raw reply, the parse result, errors, warnings, latency, and tokens), every judge decision with the exact request sent, the post-game `debrief` (every request and raw reply), the full player conversation, the result, the summary, and any error. `GameLogSchema` in [src/engine/schemas.ts](src/engine/schemas.ts) is the Zod schema the tests check the log against.

## Using the engine as a library

```ts
import { runGame } from "@/engine/game";
import { createAdapter, createJudgeAdapter } from "@/adapters";

const log = await runGame(config, {
  player: createAdapter(playerProfile),
  judge: createJudgeAdapter(judgeProfile),
  playerGuide,            // contents of prompts/player_guide.md
  onEvent: (e) => {},     // optional: live events
  signal,                 // optional: AbortSignal for cancellation
});
```

`src/engine` has no Next.js or database imports.

## Project layout

```
src/engine/     game logic: types, Zod schemas, puzzle validation, shuffle, parsing, evaluation, prompts, log assembly, runGame
src/adapters/   openai (+ openai_compatible), anthropic, google, mock, chat-judge, decision/ (generic decision-model judge: spec, presets, template helpers), shared http helpers
src/db/         Drizzle schema, connection (migrate, mark interrupted, seed)
src/services/   profiles (encryption, connection test), puzzles, games (background runs, events, views), HTTP helpers
src/app/        pages and /api route handlers
drizzle/        SQL migrations (generate new ones with `npm run db:generate`)
prompts/        player_guide.md (unchanged), judge_system.md, judge_decision.json
tests/          Vitest suites
```

The prompt files are read fresh for each game, so edits apply to the next game. Their SHA-256 hashes are recorded in every log.

## Tests

```bash
npm test            # all Vitest suites
npm run typecheck   # tsc --noEmit
```

- `tests/engine.test.ts` covers the section 14 engine cases using the mock adapter.
- `tests/adapters.test.ts` covers every provider and Jev against a fake `fetch`: request shape, error mapping, and redaction.
- `tests/api.test.ts` runs the route handlers against a temporary SQLite file.
- `tests/puzzle.test.ts` covers puzzle validation and the shuffle.

## Decisions

Points where the requirements left a choice open, or seemed to conflict, and what was chosen:

1. **Engine `GameConfig` vs. API config.** Section 6.1's config refers to stored ids, but the engine can't use the DB. So the engine's `runGame` takes a resolved `GameConfig` (the puzzle object plus profile snapshots), and the game service turns the 6.1 API config into it.
2. **`runGame` deps.** Besides the listed deps, `runGame` takes an optional `retryDelaysMs`, so tests don't wait through the real 2/4/8 s backoff.
3. **Player guide vs. engine on optional fields.** The guide says `confidence` and `reasoning` are required, but section 6.5 says a missing one is a warning, not a rejection. The engine follows 6.5. The guide was copied unchanged as instructed.
4. **Order of validation messages.** When a reply has several problems, the first failing check wins, in this order: JSON, `action`, `words` shape and count, duplicate tiles, `connection`, `word_links`, then board membership (unknown words before already-solved words), then `already_guessed`.
5. **Fenced or embedded JSON.** A fenced reply (```` ```json ````) uses the fenced content. Otherwise the whole text is tried, then the first fenced block anywhere in it, then the first top-level `{...}`.
6. **Judge calls run sequentially.** Each judge call finishes before the next player attempt. Section 6.7 allows concurrency but doesn't require it, and sequential is simpler and keeps the event order clean. `judge.attempts` counts every judge call, including provider retries.
7. **`connectionsJudged`** counts judge calls that produced a verdict. Failures are counted in `judgeErrors`.
8. **Judge error records** use `status: "error"`, `verdict: null`, and an `error: {kind, message, providerStatus}` field (`kind: "parse_error"` after three unparsable replies). They keep the last raw response when there was one.
9. **Chat-judge `requestSent`** is `{systemPromptFile, systemPromptSha256, messages: [the single user message]}`. The chat judge requires `rationale` to be a string, as 7.2 specifies. Anything else counts as a parse failure and is retried.
10. **The log is built from events.** The engine emits events and builds its returned log from them with the same `assembleLog` function the DB uses. That makes live, partial, crashed, and finished logs consistent. `conversation` is rebuilt from the attempts: one `user` message per attempt and one `assistant` message per reply. In `stateless` mode it lists every exchange in order, even though each request only contained one message.
11. **Extra log fields.** Each attempt carries `raw` (the provider response body, including any separate reasoning content). An attempt whose provider call failed has `outcome: null` and an `error` message. There is also an `attempt_failed` event type for that case. Profile snapshots include `timeoutMs`.
12. **`result.unsolvedGroups`** lists category names, like `solvedGroupsInOrder`.
13. **Providers.** OpenAI uses Chat Completions. OpenAI, OpenAI-compatible, Google, and Jev use plain `fetch`, which section 3.1 allows. Anthropic uses `@anthropic-ai/sdk` with SDK retries off, because the engine handles retries. `extraParams` is deep-merged: nested objects merge and other values replace.
14. **Anthropic and temperature.** The SDK sends API version `2026-10-21`, which rejects sampling parameters. Temperature is still sent when a profile sets it, as 8.1 requires, so leave it empty for Anthropic profiles. The connection test will show the 400 if you don't.
15. **Key redaction.** Provider error messages and test replies are scrubbed of the profile's key and anything key-shaped before they're stored or returned.
16. **Jev connection test.** Section 5.2 calls this a "Noul request", which was read as Jev's typed-question API. The test sends state `"Hello there"` with one `choice` question (`instructions: "The text is a greeting"`, criteria `yes` / `no`).
17. **Jev question id.** If `judge_decision.json`'s `questionId` is edited, the request uses that id, and the answer is read from `answers.<questionId>`.
18. **Decision defaults are stored.** On save, a decision profile (`typesafe`, `google_decision`, `openai_decision`) gets its default `model` and `baseUrl` filled in, so logs record the actual values. Its `temperature` is stored as null.
19. **Mock solver puzzle.** The seeded "Mock solver" has no puzzle in its script. The game service gives it the game's puzzle (not recorded in the snapshot), so it can solve any puzzle. Mock profiles also accept `delayMs`.
20. **Inline puzzles** are stored before the game starts. If a stored puzzle has the same id and identical content, it is reused. A different puzzle under an existing id returns 409.
21. **Puzzle upload status.** `POST /api/puzzles` returns 201 if at least one puzzle was stored, and 400 if all failed. Per-puzzle results are in the body either way. A duplicate id is a per-puzzle error.
22. **Statuses.** A game is inserted as `pending` and becomes `running` when its `game_started` event is written. Opening the database marks leftover `running` or `pending` games as `interrupted`. This happens on server start through `src/instrumentation.ts`.
23. **Seeding happens once.** It is tracked in an `app_meta` table, so deleting the seeded profiles or puzzle doesn't bring them back. `model_profiles` also has an `api_key_hint` column (the last 4 characters) so lists can show a hint without decrypting.
24. **The game view** polls `/events?after=` every 1.5 s and refetches the view when new events arrive. It stops once the game has finished. The answer grid appears only after the game ends.
25. **TypeScript 5.9** is used rather than 7.x, because Next.js's type checking relies on the TypeScript JS API.
