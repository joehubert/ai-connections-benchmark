# Agent instructions: Connections Eval

A local, single-user tool that has an AI model play NYT *Connections*, has a second model judge each correct group's stated connection, and writes a complete JSON log per game. The logs are the product: a separate analysis project consumes them.

- [README.md](README.md): how the app works today (setup, providers, API, log, numbered "Decisions").
- [REQUIREMENTS.md](REQUIREMENTS.md): the spec. Section numbers (6.5, 8.4, 11, …) are referenced in code comments and the README.

## Commands

```bash
npm test            # Vitest, all suites
npm run typecheck   # tsc --noEmit
npm run db:generate # after any change to src/db/schema.ts
npm run dev         # http://127.0.0.1:3000, mock profiles work with no keys
```

Run `npm test` and `npm run typecheck` before calling a change done.

## Keep the docs in sync

Update the docs in the same change as the code. Don't leave it for later.

**README.md** describes current behaviour. Update it when you change anything a user or script would notice: setup, env vars (also `.env.example`), providers or profile fields, the puzzle format, game rules, API endpoints or responses, the log format, the project layout, or the test commands. When you make a judgement call that the spec doesn't settle, or depart from it, add or edit an entry in the numbered **Decisions** list. Don't renumber existing entries.

**REQUIREMENTS.md** is the spec the user owns. Change it only to record a behaviour change the user asked for (for example, a new rule, provider, field, or game status). In that case, edit the relevant section so the spec matches what was built, keep the existing section numbers (add `6.5a`-style subsections instead of renumbering), and update section 14 if the required tests changed. Never edit the spec to make it match an implementation shortcut or a bug; fix the code or ask the user. If you notice the spec and the code disagree on something you didn't touch, tell the user rather than silently picking one.

In your final message, say which doc sections you changed, or that none needed changing.

## Things that affect evaluation results

- **`prompts/` is sent to the models under test.** `player_guide.md`, `judge_system.md`, and `judge_decision.json` are read fresh per game and their SHA-256 hashes go in every log, so any edit, even whitespace, starts a new prompt version and makes results incomparable with earlier games. Edit them only when asked. When you do, check that the engine still accepts and produces exactly the formats the guide describes.
- `prompts/player_guide.md` is the live player guide. `connections_agent_guide.md` at the repo root is the original handed-in version and is out of date; don't edit it or read it as current.
- **The game log is a public contract.** If you change its shape, update `GameLogSchema` in `src/engine/schemas.ts`, `assembleLog` in `src/engine/log.ts`, REQUIREMENTS section 11, and the README. A breaking change (removing or renaming a field, or changing its meaning) needs `schemaVersion` bumped; ask the user first. Adding an optional field doesn't.
- Never let the player see judge output, and never send the judge anything except the official category and the player's `connection` (spec 6.7). Tests check both.

## Architecture rules

- `src/engine/` is pure TypeScript: no Next.js, database, or `src/services` imports. It must stay runnable as a library and testable without a server.
- Every route handler under `src/app/api/` exports `runtime = "nodejs"`.
- Validate every JSON input with Zod (request bodies, puzzles, profiles, model replies). Store JSON in TEXT columns and validate on read.
- Provider errors are thrown as `ProviderError` with the right `kind`; retry logic in the engine depends on it. Adapters don't retry on their own.
- Decision-style judges go through the generic adapter in `src/adapters/decision/` and a spec in `presets.ts`, not a new bespoke adapter.
- Database changes: edit `src/db/schema.ts`, run `npm run db:generate`, and commit the new file in `drizzle/`. Never edit an existing migration.

## Secrets and safety

- API keys must never appear in API responses, logs, snapshots, events, error messages, or the browser. Run provider error text through the existing redaction (`src/adapters/http.ts`).
- Don't commit `.env`, `data/`, or any `*.db` file. Don't read `.env` values into output.
- Tests make no real network calls. Use the `mock` provider or a fake `fetch` (see `tests/adapters.test.ts`).
- The server has no authentication. Keep it bound to `127.0.0.1`.

## Out of scope

Don't add model comparison, leaderboards, aggregate stats, batch runs, charts, auth, human play, or NYT scraping (spec 1.3) unless the user asks.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
