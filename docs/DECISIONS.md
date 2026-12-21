# Decisions (ADR log)

Short architecture decision records. Newest at the bottom. Each one: context → decision → consequences.

## ADR-0001: Versions pinned at project start (2026-10-26)

Exact versions are pinned in each `package.json` (no `^`), and the lockfile is committed. Dependabot proposes updates weekly.

| Tool | Version | Notes |
|---|---|---|
| Node.js | 24.x (`.nvmrc`) | See ADR-0002 |
| pnpm | 12.15.0 | `packageManager` + `engines` + `engine-strict` |
| TypeScript | 6.0.3 | See ADR-0003 |
| Turborepo | 2.11.10 | |
| Next.js / React | 16.4.3 / 19.3.1 | App Router, `proxy.ts` |
| NestJS | 12.2.0 | ESM packages |
| @nestjs/throttler | 6.7.1 | |
| Tailwind CSS | 4.3.3 | CSS-first config |
| Zod | 4.6.7 | |
| Drizzle ORM / drizzle-kit | 0.45.4 / 0.31.11 | 1.0 is still beta |
| postgres (postgres.js) | 3.4.9 | DB driver |
| ioredis | 6.0.0 | |
| pino | 10.4.0 | |
| helmet | 8.3.0 | |
| ESLint / typescript-eslint | 10.13.0 / 8.72.0 | |
| Prettier | 3.9.10 | |
| Vitest | 5.0.5 | |
| Playwright / @axe-core/playwright | 1.64.1 / 4.14.0 | |
| Husky / lint-staged | 9.1.7 / 17.6.0 | |
| tsx | 4.23.15 | Runs TS scripts and the simulator |
| gitleaks | 8.30.1 | Installed per machine; CI downloads with checksum |

Chosen for later milestones (installed when first used): socket.io 4.8.4, @socket.io/redis-adapter 8.3.0, BullMQ 6.4.2 (installed 6.7.13 in M2, see ADR-0012), Better Auth 1.7.13, jose 6.2.13, fast-check 4.10.2, Motion 14.6.0, Zustand 5.0.16, TanStack Query 5.105.0, Lightweight Charts 5.2.1.

## ADR-0002: Stay on Node 24 for now (2026-10-26)

- **Context:** The spec pinned Node 26 (Active LTS from 28 Oct 2026). Both developers run Node 24 LTS today, and the repo's version file was misnamed (`nvmrc`).
- **Decision:** Rename it to `.nvmrc` and keep **Node 24**; `engines.node` is `>=24 <25`. The spec (§11.1) and DEVELOPMENT.md were updated in the same PR.
- **Consequences:** Node 24 is a supported LTS line. Moving to 26 later is a one-line change in `.nvmrc`/`engines`/Docker plus `@types/node`, done in its own PR once both machines and the hosts support it.

## ADR-0003: TypeScript 6.0, not 7.0 (2026-10-26)

- **Context:** TypeScript 7.0 (the Go-based compiler) is the latest release, but typescript-eslint 8.72 supports `typescript >=4.8.4 <6.1.0`, and we rely on type-aware lint rules.
- **Decision:** Pin TypeScript **6.0.3** everywhere.
- **Consequences:** Revisit when typescript-eslint supports 7.x (Dependabot will show it).

## ADR-0004: Monorepo shape and builds (2026-10-26)

- **Decision:** pnpm workspaces + Turborepo. Internal packages compile to `dist/` with plain `tsc` and expose `exports` with types; apps consume the build. All code is ESM (`"type": "module"`, NodeNext resolution); NestJS 12 itself ships as ESM.
- **Why:** Plain `tsc` output works the same in Next.js, NestJS, Vitest and Node scripts, with no bundler config per package. It is easy to explain and debug.
- **Consequence:** `pnpm dev` runs `tsc --watch` per package; Turbo builds dependencies before dependants.

## ADR-0005: One root `.env`, validated with Zod, loaded with Node's built-in loader

- **Decision:** `packages/shared/src/env` defines one Zod schema per app and a `loadRootEnv()` that uses `process.loadEnvFile` (Node ≥ 20.12) instead of the `dotenv` package. Real environment variables win over the file, so CI and hosting platforms inject values without a file.
- **Consequences:** One fewer dependency. Errors list variable *names* and problems, never values. `next.config.ts` validates at boot so a bad setting stops `next dev`/`next build`.

## ADR-0006: Two Postgres roles

- **Decision:** The Compose superuser (`POSTGRES_USER`) is the migration role (`DATABASE_MIGRATION_URL`). `pnpm bootstrap` creates an app role (`APP_DB_USER`) with only `SELECT/INSERT/UPDATE/DELETE` and default privileges for future tables (`DATABASE_URL`). `pnpm healthcheck` proves the app role cannot `CREATE` in the schema.
- **Why:** If the app is compromised, it cannot drop or alter tables (spec §7, OWASP A01/A08). Later, `game_events` gets INSERT/SELECT only, so append-only is enforced by grants, not by discipline.
- **How:** Role names and passwords are DDL identifiers/literals that can't be bound as parameters, so `ensure-roles.ts` asks Postgres to quote them with `format('%I', '%L')` instead of string concatenation.

## ADR-0007: Nonce-based CSP in Next.js

- **Decision:** `apps/web/proxy.ts` generates a fresh nonce per request and sets `script-src 'self' 'nonce-…' 'strict-dynamic'`. The root layout calls `connection()` so every page is rendered per request.
- **Trade-off:** No static pages or CDN HTML caching. Acceptable for a real-time game app; revisit with Next's experimental SRI if static marketing pages need caching.

## ADR-0008: CI uses the same `docker-compose.yml` as laptops

- **Context:** GitHub service containers can't pass command-line flags, and our Redis needs `--requirepass` and `--maxmemory-policy noeviction` (BullMQ).
- **Decision:** The integration job runs `docker compose up -d --wait` with throwaway values from `.github/ci.env`. A separate "bootstrap smoke" job proves a fresh clone sets itself up with no `.env`.

## ADR-0009: Security plugin exceptions are scoped and written down

- `eslint-plugin-security`'s `detect-object-injection` / `detect-non-literal-fs-filename` / `detect-non-literal-regexp` are disabled **only** for `scripts/**` and `packages/db/scripts/**` (local setup tools reading our own files). Elsewhere they stay on with `--max-warnings 0`, and any inline disable must carry a `-- reason`.

## ADR-0010: Security overrides for pinned transitive dependencies

- **Context:** CI's `pnpm audit --audit-level high` failed on `multer` 2.4.0 (GHSA-q7qp-rjg7-q26m, DoS), which `@nestjs/platform-express` 12.2.0 (latest) pins exactly.
- **Decision:** Force the patched `multer` 2.5.0 (same major) with `overrides` in `pnpm-workspace.yaml`. Each override has a comment naming the advisory and is removed as soon as the parent package ships the fix.
- **Override (2026-12-09):** `ws` 8.23.1 under `engine.io-client` only (GHSA-37g9-w4hg-h9qr, memory exhaustion via automatic pongs). `engine.io-client` 6.6.8, the latest, pins `ws ~8.21.0`; 8.23 is the same major. The other advisories in that audit run (`cross-spawn`, `engine.io`, `minimatch`, `ws` under `socket.io-adapter`) were fixed by refreshing the lockfile within their parents' ranges and bumping `@nestjs/cli` to 12.0.15, with no override.
- **Override (2026-12-14), replacing an earlier acceptance:** esbuild 0.25.12 under `@esbuild-kit/core-utils` only (GHSA-67mh-4wv8-2f99, moderate: esbuild's dev server answers any website). `drizzle-kit` 0.31.11, the latest, still loads its config through `@esbuild-kit/esm-loader`, whose core-utils pinned esbuild 0.18.20. The loader only calls esbuild's transform API, which 0.25 keeps; 0.25.12 is the version drizzle-kit itself uses, so nothing new is downloaded. Checked with `db:generate`. This was accepted as dev-only before; it is overridden now so the Dependabot list stays empty and a new alert stands out.
- **Override (2026-12-14):** minimatch 11.0.13 under `@nestjs/cli` only (GHSA-3924-r96c-gp9w, low: cache-key weakness in the shared matcher cache). `@nestjs/cli` 12.0.15, the latest, pins 11.0.9 exactly. ESLint and typescript-eslint allow `^11`, so a lockfile refresh moved them to 11.0.13 too, leaving one copy.
- **Override (2026-12-17):** vite 8.3.8 everywhere (GHSA-p4f5-76q4-ffq7, critical: a dev server exposed on the network allows remote code execution; 8.3.0 to 8.3.6 affected). Vitest 5.1.2, the latest, resolves vite 8.3.5 for every package, and it accepts any vite 8. We only reach vite through Vitest, which never starts a dev server and never ships in the web app or game server, but the audit fails on any critical. 8.3.8 is the last 8.3 patch (out since 2026-11-11), so the newer 8.4 line is left to Vitest. It also moves Rolldown, vite's bundler, from 1.2.15 to 1.2.19. Remove the override once a Vitest release resolves vite 8.3.7 or later.
- **Accepted (2026-11-19):** *high* GHSA-fc5q-39xc-vjpf, a ReDoS in `picomatch` <=4.0.7 with **no patched release** (4.0.7 is the latest), so no override is possible. Every path to it is tooling: `typescript-eslint` (via `@stock-ex/config`), Vitest/Vite and `tinyglobby`. They only match glob patterns from our own config, never user input, and none of it ships in the web app or game server. Listed in `auditConfig.ignoreGhsas` in `pnpm-workspace.yaml` so the audit still fails on every other high or critical advisory. **Remove the entry** once picomatch ships a fix (Dependabot will raise the bump).

## ADR-0011: Retrieval for the AI features lives in Postgres (pgvector + full-text) (2026-12-10)

- **Context:** M6 adds a rules assistant and a post-game coach that answer from our own rules text (spec 9.3, 9.4). That needs embeddings, a similarity index and keyword search over a few hundred chunks.
- **Decision:** Store chunks in Postgres: a `vector` column with an HNSW index (the `pgvector` extension) and a `tsvector` column for full-text search, merged with reciprocal rank fusion. The embedding and chat models are chosen by env vars, so the provider can change without code changes. Only `apps/ai-worker` holds the API keys.
- **Why not Redis vector search:** it needs Redis Stack modules that managed Redis plans often lack, and our Redis is sized and set to `noeviction` for queues and live games (spec 2).
- **Why not a dedicated vector database** (Pinecone, Qdrant, Weaviate): one more service to run, secure, pay for and list as a data processor, for a corpus this small.
- **Consequences (in M6, not before):** `docker-compose.yml` moves from `postgres:18-alpine` to the official `pgvector/pgvector:pg18` image (same Postgres 18); a migration runs `CREATE EXTENSION vector` as the migration role; the managed Postgres chosen in M7 must support `pgvector` (most do). The npm packages (LangGraph.js, the model SDKs, the pgvector Drizzle helpers) get their rows here when they are installed.

## Dependencies added in M0

| Package | Licence | Why we need it |
|---|---|---|
| turbo | MIT | Task runner with caching across packages. Held at 2.11.13 (2026-12-09): Windows on a developer machine refuses to run the 2.11.14 `turbo.exe` ("Permission denied"), which breaks every turbo script and the pre-commit hook there. CI runs on Linux and would not notice. Try the next release on Windows before taking it. |
| typescript, @types/node | Apache-2.0 / MIT | Language and Node types |
| eslint, @eslint/js, typescript-eslint, eslint-plugin-security, eslint-plugin-react-hooks, eslint-config-prettier, globals | MIT / Apache-2.0 | Linting incl. security and hooks rules |
| prettier | MIT | Formatting |
| husky, lint-staged | MIT | Pre-commit hook on staged files |
| zod | MIT | Runtime validation at every boundary |
| drizzle-orm, drizzle-kit | Apache-2.0 | ORM + migrations (spec) |
| postgres | Unlicense | Lean, maintained Postgres driver that Drizzle supports natively; no native build step |
| @nestjs/common, core, platform-express, cli, testing | MIT | Game server framework (spec) |
| @nestjs/throttler | MIT | HTTP rate limiting (spec) |
| reflect-metadata, rxjs | Apache-2.0 | NestJS peer dependencies |
| helmet | MIT | Security headers (spec) |
| ioredis | MIT | Redis client (spec) |
| pino | MIT | Structured logs with redaction (spec) |
| pino-pretty (dev) | MIT | Readable logs in local development only |
| next, react, react-dom, tailwindcss, @tailwindcss/postcss, postcss | MIT | Web app (spec) |
| vitest | MIT | Unit/integration tests (spec) |
| fast-check | MIT | Property tests for the engine (`packages/engine`, dev only): random seeds and random legal play, shrinking a failing game to the smallest one that still fails. Approved with the engine plan, 2026-12-09. |
| @playwright/test, @axe-core/playwright | Apache-2.0 / MPL-2.0 | E2E and accessibility tests (spec) |
| tsx | MIT | Run TypeScript scripts (DB scripts, simulator) without a build step |

| simple-icons (added for the sign-in buttons) | CC0-1.0 | Accurate brand logos for social sign-in buttons, which lucide no longer ships. Each logo is used only to identify its sign-in option. |
| better-auth 1.7.18, @better-auth/drizzle-adapter 1.7.18 (M4 accounts) | MIT | Auth library named in the spec: email + password with scrypt hashing, email verification, password reset, sessions in Postgres, OAuth, built-in rate limiting and a Turnstile captcha plugin. Telemetry is switched off in our config. The adapter is a direct dependency because pnpm doesn't let us import a package we don't list. |
| nodemailer 10.3.1, @types/nodemailer 8.0.2 (M4 email) | MIT-0 / MIT | Sends verification and reset emails over plain SMTP, so any provider works (Gmail, Brevo, Resend, Mailtrap) and nobody is locked in. No runtime dependencies. Replaces the RESEND_API_KEY plan: Resend is used through its SMTP server. |
| @marsidev/react-turnstile 1.6.3 (M4 sign-up bot check) | MIT | Small, maintained React wrapper for Cloudflare Turnstile, the library Better Auth's docs point to. Cloudflare's script is added by a trusted script, which `strict-dynamic` allows; the CSP adds only `frame-src https://challenges.cloudflare.com`. |
| jose 6.2.15 (M2 socket tokens, in `@stock-ex/shared`) | MIT | The JWT library named in the spec for the short-lived socket token. Zero dependencies, maintained by the author of several OpenID libraries, standards-only (no `alg: none` unless asked for). Signing and checking live together in `@stock-ex/shared/socket-token` so the web app and game server can't drift apart. |
| socket.io 4.8.4, @nestjs/websockets 12.3.2, @nestjs/platform-socket.io 12.3.2; socket.io-client 4.8.4 (server: dev, tests; web: runtime for the lobby) (M2 gateway) | MIT | The real-time stack named in the spec. The Nest packages match our other Nest versions. Configured WebSocket-only (no long-polling), so several game-server instances need no sticky sessions. |
| @socket.io/redis-adapter 8.3.0 (M2 gateway) | MIT | The Socket.IO team's official adapter: a broadcast from one instance reaches sockets on the others, through the Redis we already run. Uses our existing `ioredis` client. |
| obscenity 0.4.6 (M2 table chat, server only) | MIT | The spec's "basic profanity filter". No dependencies, about 660k downloads a week, maintained. Catches common disguises (`sh1t`) without flagging innocent words (Scunthorpe, assassin), which a hand-written word list gets wrong. English only: Hindi/Hinglish terms would need our own additions. |
| @dicebear/core 9.4.3, @dicebear/notionists 9.4.3 (M2 lobby avatars) | MIT (code), CC0-1.0 (Notionists art) | Chosen in the lobby asset rounds. Builds each avatar as an SVG in the browser from the player's name, with no network request, so the same name always gets the same face. Only the one style package is installed, not the whole collection. Replaced by a pick from a fixed avatar set when profiles get avatar choice (spec 8). |
| Noto Emoji SVGs (12 files in `apps/web/public/emotes/`, not a package) | Apache-2.0 | Chosen in the lobby asset rounds: chat emotes look the same on every device. Served as static files, so no emoji library is shipped. |
| Anton, Source Serif 4, IBM Plex Mono via `next/font` (M2 lobby themes) | SIL OFL 1.1 | Fonts of the tabloid theme chosen in the lobby asset rounds. Loaded only on room pages. |
| lucide-react 1.65.0 (added for the landing and login screens) | ISC | Consistent, accessible SVG icons in place of emoji. Tree-shaken per icon, renders plain inline SVG (no inline styles, so the strict CSP is unaffected), actively maintained and widely used |
| zustand 5.1.0 (M3 live game state, `apps/web`) | MIT | The spec's choice for live game state (docs/WEB_APP_PLAN.md W5). No dependencies (its React peer is optional), about 100 million downloads a week, maintained by pmndrs. Its vanilla store holds one table's latest `game:state` and the market tape, testable without React; components read it with `useStore`. |
| vercel 69.1.0, @railway/cli 5.81.1 (M3 staging deploys; CI only, not project dependencies) | Apache-2.0 / ISC | The providers' official CLIs, run with `npx` at fixed versions in `deploy-staging.yml` (ADR-0013). About 6 million and 480 thousand downloads a week; both published within the last week, so pick a newer pin only after it has been out a few days. Dependabot does not see `npx` pins: bump them by hand. |
| @langchain/langgraph 1.7.10, @langchain/core 1.5.4 (M6, `apps/ai-worker` only) | MIT | The spec's choice for the AI graphs (spec 9): the bot (observe → analyze → decide → validate → fallback) and the coach (find moments → retrieve → write → verify) are small LangGraph state graphs. Maintained by LangChain, millions of downloads a week. `@langchain/core` brings the `langsmith` client (MIT), which sends nothing unless `LANGSMITH_TRACING` is set; we never set it (docs/AI_PLAN.md A12). We use no LangChain model wrappers: model calls go through our own small OpenAI-compatible client (A4), so no provider SDK is installed. |
| bullmq 6.7.13, ioredis 6.1.1, pino 10.4.0 in `apps/ai-worker` (M6) | MIT | Already approved for the game server (ADR-0012, M0); the worker uses the same versions for the `ai` queue, its budget counters and its redacted logs. |
| `pgvector/pgvector:0.8.7-pg18-trixie` Docker image (M6, replaces `postgres:18-alpine` locally and in CI) | PostgreSQL licence | The pgvector project's official image: Postgres 18 plus the `vector` extension (ADR-0011). Pinned to an exact pgvector and Postgres major; Dependabot's Docker updates raise the bump. Uses a new volume (`pgvector-data`), so the old `pgdata` volume is left alone. |

Not added on purpose: `dotenv` (Node's built-in loader), `supertest` (Node's built-in `fetch`), `eslint-plugin-react` (doesn't support ESLint 10 yet; `dangerouslySetInnerHTML` is banned with a core `no-restricted-syntax` rule instead).

## Persistence proposal (implemented in M2/M4)

`profiles` (user_id PK → users, display_name, avatar_icon, avatar_color, age_confirmed_at, created_at, last_active_at) · `games` (id uuid, room_code, settings jsonb, seed nullable until finished, status, started_at, finished_at; indexes on status, finished_at) · `game_players` (game_id + seat PK, user_id nullable FK ON DELETE SET NULL, guest_name, is_bot, bot_level, final_cash, final_net_worth, placement; index on user_id) · `game_events` (game_id + seq PK, type, payload jsonb, created_at; app role INSERT/SELECT only) · `user_stats` (user_id PK, games_played, wins, best_net_worth, avg_placement). Better Auth tables come from its Drizzle adapter in M4.

## ADR-0012: BullMQ runs game timers and bot moves (2026-12-12)

- **Context:** M2 needs turn and decision timers that outlive a server restart, bot moves after a human-like delay, and the start countdown, all on several game-server instances sharing one Redis (docs/GAME_SERVER_PLAN.md 5.4).
- **Decision:** BullMQ **6.7.13** (MIT, maintained by Taskforce.sh, the most used Redis job queue for Node). One queue, `game`, with delayed jobs and deterministic job ids (`<code>.<version>.timeout`, `<code>.<version>.bot.<memberId>`, `<code>.countdown.<startsAt>`; BullMQ ids can't contain `:`), so a job is never added twice and a stale one finds the game has moved on. Every instance runs a worker; job payloads are Zod-checked. It uses the server's own ioredis (a peer dependency) and our Redis's `noeviction` policy (spec section 2, ADR-0008), so jobs are never evicted.
- **Version:** 6.7.14 was published the same day; 6.7.13 (six days old) was picked instead, so a release has had a few days in public before we depend on it.
- **Build scripts:** `msgpackr` (under BullMQ) offers an optional native add-on, `msgpackr-extract`, with an install script. It is set to `false` in `allowBuilds` (`pnpm-workspace.yaml`): no new install script runs, and msgpackr uses its pure-JavaScript code, which is fast enough for a few small jobs per move.
- **Why not in-process timers:** they die with the process and don't move between instances; the M2 PR 3 countdown was one, as a stopgap.
- **Why not Redis keyspace notifications or a custom sorted-set scheduler:** BullMQ already gives delayed jobs, retries, one worker per job across instances, and graceful worker shutdown.

## ADR-0013: Staging on Vercel and Railway, deployed from CI (2026-12-14)

- **Context:** M3 ends with both developers playing on staging (spec 11, 16). The spec fixes Vercel for the web app and leaves the game server's host open (Railway, Render or Fly.io).
- **Decision:** the game server, Postgres and Redis run on Railway in Singapore (docs/WEB_APP_PLAN.md W1), on the providers' own domains until M7 (W2). `.github/workflows/deploy-staging.yml` deploys after CI passes on `main` (W10). Steps are in `docs/DEPLOYMENT.md`.
- **Why Railway:** one project holds the server, Postgres and a plain Redis whose eviction policy we can set to `noeviction` for BullMQ; WebSockets work without extra setup; it bills by usage. Fly.io's usual Redis (Upstash) needs care with BullMQ's polling; Render's free web services sleep, which drops sockets.
- **Why deploy from CI, not from the providers' Git integrations:** staging then gets only commits CI passed, migrations run before the new code, and both parts deploy in a fixed order with a health check at the end.

## ADR-0014: The AI features run in a worker behind one queue (2026-12-16)

- **Context:** M6 adds the AI bot, market commentator, rules assistant and post-game coach (spec 9). Model calls are slow, cost money and return untrusted text; the game server must stay authoritative and fast.
- **Decision:** everything that talks to a model lives in `apps/ai-worker`, the only process with model keys. The game server sends Zod-checked jobs on a second BullMQ queue, `ai`, and waits outside the room's queue with a deadline (bot 8 s, headlines 5 s, rules 10 s); every failure falls back (Hard bot, template headlines, full-text search). Any OpenAI-compatible API works through env vars (`AI_BASE_URL`, `AI_CHAT_MODEL`, `AI_EMBEDDING_MODEL`); without a key the worker runs offline with a hashing embedder and no chat model. Bot views are redacted to seat labels and checked against `botViewSchema` before they leave the server; the engine checks every AI move again. Budgets (per minute, per day, per game) are counted in Redis. All decisions are A1 to A12 in `docs/AI_PLAN.md`.
- **Why not call the model from the game server:** keys would sit next to game state, and a slow provider would hold up tables.
- **Why not a provider SDK:** one `fetch` client works with any provider that offers the OpenAI-style chat-completions and embeddings endpoints (hosted ones, or local servers such as Ollama), and adds no dependencies. It asks for a JSON-schema reply; every reply is still checked with Zod, so a provider that ignores that format simply falls back. Which providers work well is what `pnpm ai:eval` is for.
- **Consequences:** a developer turns it on with `FEATURE_AI=true` and `pnpm ai:ingest`; the provider choice and its key belong to the developers (not chosen in this PR); staging needs Postgres with `pgvector` and a third Railway service when AI is turned on there.

## ADR-0015: Finished games are saved by a job, checked by replay; email moves to `packages/mail` (2026-12-18)

- **Context:** M4 saves finished games for match history, replays, stats and leaderboards (docs/PERSISTENCE_PLAN.md, P1 to P14), and the game server must now send one email itself (the inactivity notice, P13).
- **Decision:** at Game Over the game server writes the finished-game record to Redis (`stockex:finished:<gameId>`, 7 days, set once) and queues a `persist` job on the existing `game` queue. The job checks the record with Zod, replays it with the engine and compares the results, then saves the game, its seats, its move log and the stats in one transaction that does nothing the second time. Leaderboards are Redis sorted sets the job updates; a nightly `maintenance` job (03:00 IST) rebuilds them from Postgres and applies the inactive-account rules. The web app's nodemailer code and templates move into a new workspace package, `@stock-ex/mail`, used by both apps.
- **Why a job and not a write in the move handler:** saving never slows the last move; a database outage only delays it (6 attempts with backoff, and the record survives a restart); a rematch can't overwrite the record, because it has its own key.
- **Why replay before saving:** what is saved is exactly what the engine says happened; a corrupted or edited record is refused instead of becoming someone's history.
- **Dependencies:** none new. `nodemailer` and `@types/nodemailer` move from `apps/web` to `packages/mail` at the same versions.
