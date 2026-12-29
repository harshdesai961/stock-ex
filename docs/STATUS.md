# Project status tracker

The shared picture of where stock-ex stands: every milestone from `docs/PROJECT_SPEC.md` §16, what
is built, how, with what, and where to find it.

**Last updated:** 2026-12-29, **M4's done-when is met**, proven by one browser test from sign-up to
account deletion. Only the developers' legal review is left. M3 is done: staging is live and deploys automatically after CI on `main`.

**Keeping it current (both developers):** every pull request that finishes or starts a piece of a
milestone updates this file in the same PR:

- tick the item;
- add the PR number and the paths;
- move "Current focus";
- add a line to the change log at the bottom.

**Legend:** ✅ done · 🟡 in progress or partly done · ⏳ not started · 🚫 out of scope (spec §17)

## At a glance

| Milestone | Status | Progress | Main PRs |
|---|---|---|---|
| M0 Secure scaffold | ✅ Done | All items except the branch ruleset (owner action) | initial commit, #13 |
| M1 Engine, bots, simulator | ✅ Done | Engine, projection, replay, bots and simulator merged; done-when met | #33–#37, #39, #40 |
| M2 Game server | ✅ Done | Rooms, chat, game start, moves, timers, bots, presence, game over and rematch; done-when met (integration, leak, authorization and concurrency tests) | #15, #17, #19, #23, #42–#47, #52 |
| M3 Playable web app + staging | ✅ Done | Mode select, lobby, live table, dialogs, game over and the Playwright tests merged; staging live on Vercel Hobby and Railway's free plan with automatic deploys; done-when met (both developers finished a game on staging, 2026-12-22) | #5, #20, #31, #53–#55, #68 |
| M4 Accounts, privacy, persistence | 🟡 Built and merged | Sign-in, Google, 18+, Turnstile, email verification (#10, #12); saved games, history, replay viewer, stats, leaderboards, export, delete, inactive accounts and legal pages (#64); done-when met (Playwright: sign-up to deletion, emailed links included); left: the legal review | #10, #12, #58, #64, #71, #72 |
| M5 Polish | ⏳ Head start | Theme, lobby themes, sounds and How to Play exist from earlier PRs | #5, #10, #31 |
| M6 AI | 🟡 Built and merged | AI bot, headlines, rules assistant, coach graph and evals, all with fallbacks and a fake model; live numbers and coach storage (with M4) left | #38, #59 |
| M7 Ship | ⏳ Not started | n/a | n/a |

## Current focus

1. **M2 plan merged, #42** (`docs/GAME_SERVER_PLAN.md`, approved 2026-12-12). Decisions G1 to
   G4 were confirmed on 2026-12-12:
   - host-picked turn timer (default 45 s) and 20-second decisions;
   - timers keep running during a disconnect;
   - a Medium bot plays for anyone who leaves;
   - 3 timeouts in a row also hand the seat to the AFK bot.
2. **M2 PR 2 merged, #43:** game settings and bots in the lobby.
3. **M2 PR 3 merged, #44:** start a game and send each player their state.
4. **M2 PR 4 merged, #45:** `game:action` and `game:decision`, with the leak and authorization
   tests.
5. **M2 PR 5 merged, #46:** BullMQ timers, timeouts, bot moves and restart recovery.
6. **M2 PR 6 merged, #47:** presence, disconnects and AFK bots (G2 to G4).
7. **M2 PR 7 merged, #52:** game over, rematch, graceful shutdown and the two-instance
   concurrency tests. **M2 is done.**
8. **M3 plan merged, #53** (`docs/WEB_APP_PLAN.md`). Decisions W1 to W4 were confirmed on
   2026-12-14:
   - staging on Vercel (web) and Railway (server, Postgres, Redis), Singapore region;
   - the providers' own domains until M7;
   - bot games go straight to the table from the mode select;
   - casual public rooms come after M3.
9. **M3 PR 2 merged, #54:** game state on the client: the Zustand table store, the
   `PlayerView → TableView` mapper, the Market Tape lines and the server clock offset.
10. **M3 PRs 3 to 8 merged, in one PR, #55:**
    - the table on real games, with resend-safe moves;
    - the trade, windfall and decision dialogs, the AFK banner and game over with rematch;
    - lobby host controls and the countdown;
    - the mode select with bot games;
    - the fast test clock and the Playwright multiplayer and bot tests;
    - the staging deploy workflow and `docs/DEPLOYMENT.md`.
11. **Staging live, #68 (2026-12-21):** Vercel Hobby and Railway's **free plan**, moving to
    Railway Hobby ($5/month) once the game is more polished. `docs/DEPLOYMENT.md` has the steps.
    `STAGING_ENABLED=true` is set, so every merge to `main` deploys after CI passes. Both
    developers finished a game there on 2026-12-22. **M3 is done.**
12. **M4 plan merged, #58** (`docs/PERSISTENCE_PLAN.md`). Decisions P1 to P4 were
    confirmed on 2026-12-14:
    - a game is saved only if an account holder played; guests are stored as "Guest 3", never
      by nickname;
    - a game is kept while at least one seat links to an account, then deleted;
    - leaderboards by wins, all-time and weekly (Monday IST), counting only games with two or
      more people;
    - legal pages drafted in a PR and reviewed by both developers; the grievance contact comes
      from `GRIEVANCE_EMAIL`.
13. **Dependabot fixes merged, #56:** esbuild and minimatch overrides (ADR-0010).
14. **M6 merged, #59** (`docs/AI_PLAN.md`, A1 to A12; started 2026-12-16 and confirmed
    with the developers that day):
    - the AI worker on its own `ai` queue: AI bot (LangGraph), market headlines, rules
      assistant, coach graph, budgets and a fake model;
    - the server's AI client, `GET /api/features`, `POST /api/rules/ask` and the `llm` bot level;
    - the Ask the rules box, the AI level and thoughts and headlines on the tape;
    - `pnpm ai:ingest`, `pnpm ai:eval`, `pnpm ai:sim`.

    Left for the developers: choose a provider, then run `pnpm ai:eval` and `pnpm ai:sim` with
    a key and record the numbers in `docs/LEARNING.md`. The coach's "Review my game" button and
    stored reviews come with M4 match history.

15. **The rest of M4 merged, #64** (2026-12-21; `docs/PERSISTENCE_PLAN.md` steps 2 to 9, in
    one PR):
    - finished games with an account seat saved by a `persist` job, replay-checked first;
      append-only `game_events`; `user_stats`;
    - `/history`, `/history/<id>`, the replay viewer, `/leaderboards` (Redis sorted sets),
      the signed-in landing cards and View in history on Game Over;
    - avatar picker, Download my data, Delete my account (emailed link for everyone, plus the
      password for email accounts), the nightly inactive-account job;
    - `/privacy`, `/terms`, `/community-guidelines`, `/grievance` (drafts needing legal
      review), the sign-up policy box and `GRIEVANCE_EMAIL`;
    - the email code moved to `packages/mail` so the game server can send the inactivity
      notice.

    All five CI jobs passed, including the integration tests and the Playwright and axe suite.
    Finished on 2026-12-29 (#71, #72):
    - a browser test of the whole account journey, with the emailed links read from a small test
      mail server (`apps/web/e2e/mailbox.ts`), and one of the password reset;
    - contrast fixes it found: the replay bar and the green price changes;
    - expired sessions, links and rate-limit counters (they hold IP addresses) deleted nightly;
    - the Privacy Policy corrected to match the code (version 2026-12-29);
    - `pnpm bootstrap` fills in `GRIEVANCE_EMAIL`, so `pnpm typecheck` works on a fresh clone.

    Left for the developers: the legal review (questions under Known follow-ups).

## Open pull requests and branches

| What | Where | State |
|---|---|---|
| #72 Finishing M4: the account journey test, privacy fixes | `feat/m4-finish` | In review |

---

## M0: Secure scaffold ✅

**Done when** (spec): on a fresh clone, `pnpm bootstrap` then `pnpm dev` boots all apps on Windows
and macOS/Linux, `pnpm healthcheck` passes, CI is green, and a commit containing a fake secret is
blocked.

| Item | Status | How and with what | Where |
|---|---|---|---|
| Monorepo | ✅ | pnpm workspaces + Turborepo; packages build to `dist/` with `tsc` | `pnpm-workspace.yaml`, `turbo.json` |
| Shared configs | ✅ | TypeScript strict presets, ESLint (security, react-hooks, engine purity rules), Prettier, Tailwind | `packages/config` |
| One-command setup | ✅ | Node scripts (work in PowerShell, bash and the Desktop app): bootstrap, healthcheck, local DB reset | `scripts/bootstrap.mjs`, `scripts/healthcheck.mjs`, `scripts/db-reset.mjs` |
| Local services | ✅ | Docker Compose: Postgres 18, Redis 8 with `requirepass`, bound to localhost | `docker-compose.yml` |
| Validated env | ✅ | Zod schemas per app; boot fails on missing or `CHANGE-ME` secrets | `packages/shared/src/env/`, `.env.example` |
| Database roles | ✅ | Separate app role (data only) and migration role (DDL) | `packages/db`, `pnpm db:migrate` |
| CI | ✅ | GitHub Actions: format, lint, typecheck, unit tests, build; integration tests on Postgres + Redis; Playwright + axe; `pnpm audit`; gitleaks; bootstrap smoke test; actions pinned to SHAs | `.github/workflows/ci.yml` |
| Pre-commit | ✅ | Husky + lint-staged (Prettier, ESLint) + gitleaks + `turbo typecheck --affected` | `.husky/`, `package.json` |
| Dependency hygiene | ✅ | Dependabot, pinned versions, frozen lockfile, install scripts blocked except approved, audit overrides documented | `.github/dependabot.yml`, `pnpm-workspace.yaml`, ADR-0010 |
| Logging | ✅ | pino with redaction of tokens, cookies, passwords, emails | `apps/server/src/logger/` |
| Security headers | ✅ | helmet, strict nonce CSP, CORS allowlist | `apps/server/src/bootstrap.ts`, `apps/web/proxy.ts` |
| Branch ruleset on `main` | ⏳ | PR + 1 approval + green checks; the repo owner applies it | GitHub settings |

---

## M1: Engine, heuristic bots, simulator ✅

**Done when** (spec): all engine and property tests pass, 1,000 simulated 6-player games finish
without errors, and Hard beats Easy in more than 60% of games. **Met in #40, 2026-12-12:** 1,000
games, 0 errors, Hard ahead of Easy in 74.5% of 4,000 pairings, 115 tests.

**How it's built:** pure TypeScript. No I/O, clock, `Math.random` or `process` (ESLint enforces
this), so the same seed and moves always give the same game. Plan: `docs/ENGINE_PLAN.md`.
Rulings R1–R11: `docs/rules/rules.md`.

| Item | Status | How and with what | Where | PR |
|---|---|---|---|---|
| Rules write-up and plan | ✅ | Rules in our own words plus rulings R1–R11; seven-PR plan | `docs/rules/rules.md`, `docs/ENGINE_PLAN.md` | #33 |
| Seeded randomness | ✅ | sfc32 from a 128-bit hex seed, Fisher–Yates with rejection sampling | `packages/engine/src/core/rng.ts` | #34 |
| Deck and deal | ✅ | 108 cards with stable ids (`C4:-15:2`); round-robin deal with the windfall cap (R10) | `src/core/deck.ts`, `src/core/period.ts` | #34 |
| Settings and `createGame` | ✅ | Periods 1–20, cash ₹6–10 lakh, house rules; validated input | `src/config/settings.ts`, `src/core/create.ts` | #34 |
| Trading | ✅ | Buy, sell, pass; 3 rounds; lots of 1,000; cash, bank and insolvency checks | `src/rules/trading.ts` | #35 |
| Legal actions and timeouts | ✅ | `getLegalActions`, `waitingFor`, `applyTimeout` with stale-timer check | `src/core/legal.ts`, `src/core/apply.ts` | #35 |
| Windfalls | ✅ | Loan Stock, Debenture, Rights Issue with the offer round (R1, R7) | `src/rules/windfalls.ts` | #36 |
| Resolution | ✅ | Reveal, Chairman/Director privileges (R2, R3, R6, R11), movement, Share Suspended, prices, currency (R4), insolvency (R8) | `src/rules/resolution.ts`, `src/rules/roles.ts` | #37 |
| Scoring and Game Over | ✅ | Net worth, cash tie-break, shared placements; seed revealed | `src/rules/scoring.ts` | #37 |
| Projection (anti-cheat) | ✅ | `projectForPlayer`: allowlisted plain-JSON `PlayerView` with own hand, card counts, legal actions; `projectEvents` hides other hands | `src/view/project.ts`, `src/view/types.ts` | #39 |
| Replay | ✅ | `replay(settings, players, seed, log)` rebuilds a game; stops at a refused entry | `src/replay.ts` | #39 |
| Property tests | ✅ | fast-check: shares conserved, nothing negative, no leaks, replays match, refused moves change nothing | `src/**/*.test.ts`, `src/testing/random-play.ts` | #34–#39 |
| Heuristic bots | ✅ | `chooseAction(level, view, rng)`: Easy (random), Medium (expected value), Hard (card counting, roles, currency, suspensions for placement) | `src/bots/` | #40 |
| Simulator | ✅ | `pnpm sim -- --players --periods --bots --games --seed`; 50-game batch inside `pnpm test` | `src/sim/run.ts`, `src/sim/cli.ts` | #40 |
| Milestone notes | ✅ | Plain-language M1 section | `docs/LEARNING.md` | #40 |

**Public API** (`packages/engine/src/index.ts`): `createGame`, `applyAction`, `applyTimeout`,
`getLegalActions`, `waitingFor`, `projectForPlayer`, `projectEvents`, `replay`, plus (#40)
`chooseAction`, `BOT_LEVELS`, `Rng`.

---

## M2: Game server ✅

**Done when** (spec): socket integration, projection-leak, authorization and concurrency tests
pass.

**Plan:** `docs/GAME_SERVER_PLAN.md`: seven PRs, decisions G1 to G8.

**How it's built:** NestJS 12 with a Socket.IO gateway. Identity comes only from the verified
socket token. Redis holds room state, chat and rate-limit counters and runs the Socket.IO adapter.

| Item | Status | How and with what | Where | PR |
|---|---|---|---|---|
| Socket tokens | ✅ | Next.js issues a 5-minute HS256 JWT (`jose`) for accounts and guests; guest id in an httpOnly cookie | `packages/shared/src/socket-token.ts`, `apps/web/app/api/socket-token/route.ts` | #15 |
| Socket gateway | ✅ | Token checked on connect and reconnect; Origin allowlist; WebSocket only; 16 KB message cap | `apps/server/src/realtime/` | #17 |
| Rate limits | ✅ | Redis counters shared by all instances (connections per IP, events per user) plus per-socket limits | `apps/server/src/realtime/rate-limit.ts` | #17 |
| Multi-instance broadcasts | ✅ | `@socket.io/redis-adapter` | `apps/server/src/realtime/redis-io.adapter.ts` | #17 |
| Rooms | ✅ | Create, join by 5-letter code, seats, spectators (max 10), leave, kick; per-room member ids, never account ids | `apps/server/src/rooms/room.gateway.ts`, `room-rules.ts` | #19 |
| Room storage | ✅ | Redis snapshot with TTL, compare-and-set saves, in-process per-room queue | `apps/server/src/rooms/room-store.ts` | #19 |
| Game settings and bots in the lobby | ✅ | Host-only `room:updateSettings` (periods, starting cash, turn timer per G1, house rules; limits taken from the engine); `room:addBot` and `room:removeBot` (Easy, Medium, Hard; human-like names per G8; never host; a room left with only bots closes; shares the 20-a-minute budget with new rooms) | `apps/server/src/rooms/room-rules.ts`, `room.gateway.ts`, `packages/shared/src/room.ts` | #43 |
| Starting a game | ✅ | Host-only `room:start` and `room:cancelStart` with a 3-second countdown (G5); room status lobby → countdown → playing; the game is created with a `node:crypto` seed and saved as a snapshot at `stockex:game:<code>`; every socket gets its own `game:state` and `game:events` projection; a refreshed tab gets the game back; seats and settings are fixed once the countdown starts, and newcomers can only watch (G7); a player who leaves mid-game stays seated as away. Rooms and games share `KeyedQueue` and `KeyedStore` (one change at a time per room, compare-and-set across servers). Shutdown waits for disconnect handlers and the countdown (`InFlight`) before closing Socket.IO's Redis clients; this fixed the "Connection is closed" error that failed #43's integration job | `apps/server/src/game/`, `apps/server/src/store/`, `apps/server/src/realtime/in-flight.ts`, `apps/server/test/game.int.test.ts`, `packages/shared/src/game.ts` | #44 |
| Game moves | ✅ | `game:action` (buy, sell, pass, windfalls) and `game:decision` (rights offers, Chairman/Director withdrawals, Share Suspended) with `{ actionId, version, action }`; Zod schemas mirror the engine's `Action` with a compile-time check; the mover comes only from the socket's seat; engine refusals reach the player with their code (`NOT_YOUR_TURN`, `STALE_VERSION`, …); a resent `actionId` gets its first reply and changes nothing (last 200 moves remembered); every accepted move is logged for `replay`. Broadcasts go to per-viewer channels instead of `fetchSockets`. Game handlers answer exceptions with a typed `internal` error (`guarded`). Leak test plays a whole game over sockets and searches every message; authorization test covers spectators, wrong turn, stale versions and resends | `apps/server/src/game/game-rules.ts`, `game.gateway.ts`, `game-views.ts`, `apps/server/src/realtime/guard.ts`, `apps/server/test/game-leak.int.test.ts`, `game-auth.int.test.ts`, `packages/shared/src/game.ts` | #45 |
| Table chat | ✅ | History of 50, profanity masking (`obscenity`), per-viewer mute, reports queue | `apps/server/src/rooms/chat*.ts`, `packages/shared/src/chat.ts` | #23 |
| Turn and decision timers | ✅ | BullMQ 6.7.13 (ADR-0012), one `game` queue: after every change the server saves the next deadline in the snapshot and adds a delayed `timeout` job (fixed job id, Zod-checked payload); when it fires, `applyTimeout` applies the default (R5); a stale job is ignored. Host-picked turn time, 20-second decisions, one shared window per privilege step (G1, R3). The timer reaches clients inside `game:state`. The start countdown is a job too. On boot, jobs for every live game and countdown are re-added | `apps/server/src/game/game-queue.ts`, `game-rules.ts`, `game.gateway.ts`, `packages/shared/src/jobs.ts`, `apps/server/test/game-timers.int.test.ts` | #46 |
| Bots in live games | ✅ | A delayed `bot` job (1 to 2.5 s, `node:crypto`, G6) for each bot being waited on; `chooseAction` sees only the bot's own projection and uses its saved generator, and the move goes through the same engine checks as a player's; a refused bot move is logged and the timer default applies. Tested with a whole bots-and-idle-human game to Game Over | `apps/server/src/game/game-rules.ts`, `game.gateway.ts` | #46 |
| Graceful shutdown | ✅ | Every client event runs through `InFlight.serve` (typed `internal` reply on an exception, `unavailable` once shutdown begins); shutdown closes the BullMQ worker, waits for handlers, then closes sockets and Redis | `apps/server/src/realtime/in-flight.ts`, `apps/server/src/game/game.gateway.ts` | #52 |
| Reconnection and AFK takeover | ✅ | A player who drops keeps the seat for 60 s while the timer runs (G2); then, or at once if they leave (G3), or after 3 timeouts in a row (G4), a Medium bot plays it, shown as `afk` in `game:state`'s `control`; `game:takeBackControl` gives it back (own seat only; their own moves are refused until then). An `afk` job checks they are still away since the same moment, so coming back in time needs no clean-up. The room keeps each member's socket ids (tabs), so disconnects and kicks no longer use `fetchSockets()` | `apps/server/src/rooms/room-rules.ts`, `room.gateway.ts`, `apps/server/src/game/game-rules.ts`, `game.gateway.ts`, `apps/server/test/game-presence.int.test.ts` | #47 |
| Game over and rematch | ✅ | At Game Over the room becomes `finished` and keeps the final view (seed included) for anyone joining; host-only `room:rematch` with `same-table` (countdown, new seed, same seats; AFK seats back to their owners) or `lobby` (game dropped, seats and settings kept) | `apps/server/src/rooms/room-rules.ts`, `apps/server/src/game/game.gateway.ts`, `apps/server/test/game-finish.int.test.ts` | #52 |
| Replay log | ✅ | Every accepted move and timeout is logged in the snapshot; a test replays a finished game (timeouts and bot moves included) to exactly its final state | `apps/server/src/game/game-rules.ts`, `apps/server/test/game-finish.int.test.ts` | #45, #52 |
| M2 tests | ✅ | Socket integration (rooms, chat, moves, timers, presence, game over), projection leak, authorization and concurrency (two instances on one Redis) tests; the concurrency and presence tests fail when their safeguard is removed on purpose | `apps/server/test/*.int.test.ts` | #17–#23, #44–#47, #52 |
| Chat moderator screen | 🚫 | Moved out of M2 (plan section 9); reports are queued | n/a | n/a |

---

## M3: Playable web app + staging ✅

**Done when** (spec): the Playwright multiplayer test passes locally and both developers finish a
game against each other on staging.

**Plan:** `docs/WEB_APP_PLAN.md`: eight PRs, decisions W1 to W10.

**How it's built:** Next.js 16 App Router, React 19, Tailwind, `socket.io-client`, Zustand. The
table draws a `TableView` that `toTableView` maps from the server's `game:state`.

| Item | Status | How and with what | Where | PR |
|---|---|---|---|---|
| Landing page and practice round | ✅ | "Call the Market" teaching toy (not the real rules) | `apps/web/app/page.tsx`, `src/lib/practice.ts` | #5 |
| How to Play manual | ✅ | Manual page with index | `apps/web/app/how-to-play/` | #5 |
| M3 plan | ✅ | Screens, flows, staging steps, tests and eight PRs; W1 to W10 accepted | `docs/WEB_APP_PLAN.md` | #53 |
| Mode select screen | ✅ | `/play`: Bots tab (Easy / Medium / Hard, 2 to 6 players); Casual and Ranked "coming soon"; landing Play leads here (W4) | `apps/web/app/play/`, `src/components/mode-select.tsx` | #55 |
| Room lobby screen | ✅ | Create, join by code, invite links, chat, themes; host settings (seats, periods, cash, turn time, house rules), bots, Open the Market with a countdown and Cancel | `apps/web/app/room/[code]/`, `src/components/room-lobby.tsx`, `lobby/` | #20, #31, #55 |
| Game table screen | ✅ | Full layout; trade dialog (chips, slider, total, cash after), windfall and decision dialogs with their timers and defaults, AFK banner with Take back control, game over with standings, seed and rematch; preview at `/dev/table` | `src/components/table/`, `src/components/live-table.tsx` | #31, #55 |
| Game state on the client | ✅ | Zustand store per table (W5) keeps the newest `game:state` and writes `game:events` to the Market Tape once; `toTableView` maps the server's view, timer and seat control; turn ring on the server clock from `presence:ping` (W7) | `apps/web/src/lib/game-store.ts`, `game-mapper.ts`, `game-tape.ts`, `server-clock.ts` | #54 |
| Wire the table to real games | ✅ | `/room/[code]` shows the lobby or the table (W8); one move at a time with a random `actionId`, resent unchanged after a reconnect; the table clock from the game's `startedAt` | `src/components/live-table.tsx`, `src/lib/move-sender.ts` | #55 |
| Guest play vs bots end to end | ✅ | Start Game: private room, bots, Open the Market, straight to the table (W3, W6) | `src/components/mode-select.tsx`, `apps/web/e2e/bots.spec.ts` | #55 |
| Playwright multiplayer test | ✅ | Two browsers: create and join by code, host settings and a bot, both see their own cards, a buy and a pass through the UI, a refresh mid-game, Game Over with rematch for the host only, back to the lobby; axe on lobby and table. Playwright starts the game server with `GAME_CLOCK=fast` (W9); CI's e2e job now has Postgres and Redis | `apps/web/e2e/multiplayer.spec.ts`, `playwright.config.ts` | #55 |
| Staging deployment from `main` | ✅ | After CI passes on `main`: migrate, deploy the server to Railway and the web app to Vercel, check health (W1, W2, W10, ADR-0013). Live on Vercel Hobby and Railway's free plan; the workflow builds every package the web app needs; automatic deploys on (`STAGING_ENABLED=true`, 2026-12-21) | `.github/workflows/deploy-staging.yml`, `docs/DEPLOYMENT.md` | #55, #68 |
| Developers' game on staging | ✅ | Both developers finished a game against each other on staging (2026-12-22): the last done-when item | https://stock-ex-staging.vercel.app | n/a |

---

## M4: Accounts, privacy and persistence 🟡

**Done when** (spec): a finished game appears in history and replays correctly; export and delete
work end to end.

**Plan:** `docs/PERSISTENCE_PLAN.md`: nine PRs, decisions P1 to P14.

**State:** everything is merged (#10, #12, #58, #64), green in CI on #64. Done-when, item by
item:

- a finished game appears in history and replays: `apps/web/e2e/account-journey.spec.ts` signs up
  through the emailed link, finishes a game, finds it in history and replays it to the end;
- account deletion: the same test deletes the account through its emailed link and checks that
  login is refused; the integration tests cover the games (shared ones anonymised, the rest
  deleted);
- data export: a signed-in download through the account page, its content and the three-an-hour
  limit are covered by Playwright (`apps/web/e2e/export.spec.ts`); the integration tests check
  that a shared game reveals nothing about the other players.

Still open: the legal review of the policy pages (the 🟡 row below).

**How it's built:** Better Auth in Next.js with the Drizzle adapter; sessions in Postgres;
nodemailer over SMTP (`docs/EMAIL.md`).

| Item | Status | How and with what | Where | PR |
|---|---|---|---|---|
| Email + password sign-in | ✅ | Better Auth; scrypt hashes; rate limits stored in Postgres | `apps/web/src/lib/auth.ts`, `app/api/auth/` | #10 |
| Google sign-in (Discord, Facebook, X switchable) | ✅ | OAuth with state + PKCE; tokens encrypted at rest; safe account linking | `src/lib/auth.ts`, `auth-notices.ts` | #10, #12 |
| 18+ confirmation | ✅ | Server-side hook, timestamp stored | `packages/shared/src/auth.ts`, `src/lib/auth.ts` | #10 |
| Turnstile | ✅ | On sign-up and reset requests, verified server-side | `src/components/auth-card.tsx`, `src/lib/auth.ts` | #10 |
| Email verification and password reset | ✅ | No session before verification; sessions revoked on reset | `src/lib/email/`, `app/reset-password/` | #10 |
| Profiles and account page | ✅ | Display name, sign out everywhere; avatar picker from a fixed set (M4) | `packages/db/src/profiles.ts`, `app/account/`, `src/components/avatar-picker.tsx` | #10, #64 |
| M4 plan (the rest of M4) | ✅ | Decisions P1 to P14 | `docs/PERSISTENCE_PLAN.md` | #58 |
| Games and events tables | ✅ | `games`, `game_players`, `game_events` (append-only: UPDATE and DELETE revoked from the app role), `user_stats`; migration 0002 | `packages/db/src/schema/games.ts`, `stats.ts`, `src/games.ts` | #64 |
| Saving finished games | ✅ | Game Over writes a record to Redis, a BullMQ `persist` job replays it with the engine and saves it in one idempotent transaction; recovered on restart | `apps/server/src/history/` | #64 |
| Match history, replay viewer, stats, leaderboards | ✅ | Server components read Postgres by account; the replay runs the engine in the browser with the live table's mapper; leaderboards in Redis sorted sets (all-time, weekly from Monday IST), served by the game server | `app/history/`, `app/leaderboards/`, `src/lib/replay.ts`, `src/components/replay-viewer.tsx`, `apps/server/src/history/leaderboard.*` | #64 |
| Data export and account deletion | ✅ | `GET /api/account/export` (3 an hour, JSON download); Better Auth delete-user with an emailed link, `deleteAccount` in one transaction | `app/api/account/export/`, `packages/db/src/accounts.ts`, `src/lib/auth.ts` | #64 |
| Inactive-account job (3 years) | ✅ | Nightly BullMQ job (03:00 IST): notice by email, deletion 30 days later unless the person comes back; also deletes expired sessions, links and rate-limit counters, and rebuilds the leaderboards | `apps/server/src/history/maintenance.service.ts`, `packages/mail/` | #64 |
| Privacy Policy, Terms, Community Guidelines, grievance contact | 🟡 | Plain-language drafts, marked as needing legal review; separate policy box at sign-up; `GRIEVANCE_EMAIL` required in production | `app/privacy/`, `app/terms/`, `app/community-guidelines/`, `app/grievance/` | #64 |

---

## M5: Polish ⏳

| Item | Status | Where |
|---|---|---|
| Visual design (board-game theme, lobby themes) | 🟡 head start | `apps/web/src/lib/lobby-themes.ts`, `src/components/` (#10, #31) |
| Sounds | 🟡 head start | `apps/web/src/lib/sounds.ts` |
| Reveal animation | ⏳ | n/a |
| Coach marks | ⏳ | n/a |
| Responsive layouts at all six widths | ⏳ | n/a |
| Accessibility pass | 🟡 | axe checks in Playwright today |
| Company candle charts (TradingView Lightweight Charts) | ⏳ | n/a |

---

## M6: AI ⏳

**Done when** (spec, updated in #38):

- AI bots finish full games with 0 illegal moves reaching the engine;
- the rules golden set reaches recall@5 ≥ 90%, and every answer cites a retrieved section;
- every stored coach review passes `verify`;
- everything still works through its fallback with AI off.

| Item | Status | How and with what | Where |
|---|---|---|---|
| Spec and decisions | ✅ | Spec §9.2–9.5, ADR-0011 (pgvector in Postgres), data inventory, threat model (OWASP LLM Top 10) | `docs/PROJECT_SPEC.md`, `docs/DECISIONS.md` (#38) |
| Engine hooks | ✅ | `PlayerView` includes legal actions; one `chooseAction` contract; pure helpers usable as tools | `packages/engine/src/view/`, `src/bots/` (#39, #40) |
| Plan | ✅ | A1 to A12, confirmed 2026-12-16; ADR-0014 | `docs/AI_PLAN.md`, `docs/DECISIONS.md` (#59) |
| Worker app | ✅ | BullMQ worker on the `ai` queue (Zod-checked jobs), any OpenAI-compatible provider by env vars, budgets per minute, day and game in Redis, redacted pino logs; offline hashing embedder and fake model | `apps/ai-worker/src/main.ts`, `src/jobs.ts`, `src/model/` (#59) |
| LLM bot (LangGraph.js) | ✅ | observe → analyze → decide → validate (one retry) → fallback to Hard; redacted, schema-checked views; the engine checks every move again; thoughts on the tape | `apps/ai-worker/src/bot/`, `apps/server/src/game/` (#59) |
| Market commentator | ✅ | Templates at once after each reveal, then the model's fictional headlines; filtered, ≤ 100 characters | `apps/ai-worker/src/commentator.ts`, `game.gateway.ts` (#59) |
| Rules assistant (RAG) | ✅ | `rule_chunks` with pgvector HNSW + full-text, RRF; cited, Zod-checked answers; 24 h cache, 5/min per IP; full-text search when off, slow or over budget; box on How to Play and the table's Quick rules | `apps/ai-worker/src/rules/`, `apps/server/src/ai/`, `apps/web/src/components/ask-rules.tsx` (#59) |
| Post-game coach | 🟡 | Graph built and tested: summary → moments → retrieve → write → verify → template. Storing reviews and the button wait for M4 match history (A1) | `apps/ai-worker/src/coach/` (#59) |
| Evaluations | 🟡 | `pnpm ai:eval` (40-question golden set, coach verify rate) and `pnpm ai:sim` run with `--fake`; offline recall@5 81.6%. Live numbers wait for a provider | `apps/ai-worker/src/eval/`, `src/cli/` (#59) |

---

## M7: Ship ⏳

| Item | Status |
|---|---|
| Production deployment (managed Postgres and Redis near India, Cloudflare) | ⏳ |
| Sentry (web + server, PII scrubbing) and uptime monitor | ⏳ |
| Backup restore tested | ⏳ |
| Artillery Socket.IO load test | ⏳ |
| README with architecture diagram, GIF/screenshots, live demo link, "what we learned" | ⏳ |

---

## Where to find things

| Need | Look in |
|---|---|
| What we're building (wins over every other doc) | `docs/PROJECT_SPEC.md` |
| Game rules and rulings R1–R11 | `docs/rules/rules.md` |
| How the pieces fit | `docs/ARCHITECTURE.md`, `docs/TECH_STACK.md` |
| Setup, daily workflow, troubleshooting | `docs/DEVELOPMENT.md` |
| Why we chose each dependency (ADRs) | `docs/DECISIONS.md` |
| Security threats and controls, per milestone | `docs/THREAT_MODEL.md` |
| Personal data we hold | `docs/DATA_INVENTORY.md` |
| Engine design | `docs/ENGINE_PLAN.md` |
| Game server design (M2) | `docs/GAME_SERVER_PLAN.md` |
| Web app design (M3) | `docs/WEB_APP_PLAN.md` |
| Game history, privacy rights and legal pages design (M4) | `docs/PERSISTENCE_PLAN.md` |
| Email setup | `docs/EMAIL.md` |
| Deployments | `docs/DEPLOYMENT.md` |
| Incidents and breach steps | `docs/INCIDENT_RUNBOOK.md` |
| Plain-language lessons per milestone | `docs/LEARNING.md` |

## Known follow-ups

- Dependabot reports 2 vulnerabilities on `main` (1 moderate, 1 low): review on the repo's Security
  tab.
- `docs/DECISIONS.md` ADR-0001 still says fast-check 4.10.2 is planned; 4.11.0 is installed.
- The landing page's practice round is a teaching toy; the real rules run only on the server.
- A server that crashes leaves its socket ids in the rooms, so its players look connected until
  they rejoin; the idle streak (G4) still hands such a seat to a bot. A per-server heartbeat could
  clear them sooner if that turns out to matter.
- M6: no AI provider chosen yet. The done-when numbers (recall@5 ≥ 90%, 0 illegal moves, every
  review verified) need a live `pnpm ai:eval` and `pnpm ai:sim` run with a key.
- M6: the coach's stored reviews and "Review my game" button can now build on M4 match history
  (`game_reviews` table not added yet).
- M4: the legal pages need a legal review before any commercial launch. The drafts now match the
  code (checked 2026-12-29). Questions for the review:
  - may under-18s play and chat as guests, given the DPDP Act's rules on children's data;
  - security logs are promised for at least a year: check that the hosting plan keeps them that long;
  - the 7-day reply and 30-day resolution times, and the liability wording in the Terms;
  - the guidelines mention suspending accounts and removing messages, but there is no moderator
    screen yet; reports wait in Redis for 30 days.
- M4: staging's web app shows a grievance address. Production needs a mailbox both developers can
  read, plus the SMTP settings on the web app and the game server (for the inactivity notice).

## Change log

| Date | Change | PR |
|---|---|---|
| 2026-12-12 | Tracker created; reflects everything merged up to #39; #40 opened | #41 |
| 2026-12-12 | #40 merged: M1 done. M2 game-server plan added (G1 to G8) | #42 |
| 2026-12-12 | #42 merged. Game settings and bots in the lobby | #43 |
| 2026-12-12 | #43 merged (its integration job failed on a shutdown race). Starting a game: countdown, snapshot, per-socket views; shutdown race fixed | #44 |
| 2026-12-12 | #44 merged. Game moves with idempotency, leak and authorization tests; per-viewer broadcast channels | #45 |
| 2026-12-12 | #45 merged. BullMQ timers, timeouts, bot moves and restart recovery; countdown moved to a job | #46 |
| 2026-12-12 | #46 merged. Presence: grace period, AFK seats, leaving mid-game, idle streak, take back control; disconnects and kicks off `fetchSockets()` | #47 |
| 2026-12-13 | #47 merged. Game over, rematch, graceful shutdown, guarded room and chat handlers, two-instance concurrency tests; M2 done | #52 |
| 2026-12-14 | #52 merged: M2 done. M3 plan added (W1 to W10) | #53 |
| 2026-12-14 | Game state on the client: table store, `PlayerView → TableView` mapper, Market Tape, server clock; Zustand added | #54 |
| 2026-12-14 | #53 and #54 merged. M3 PRs 3 to 8 together: live table, dialogs, lobby controls, mode select, fast test clock, multiplayer and bot e2e tests, staging workflow | #55 |
| 2026-12-14 | #55 merged. M4 plan added: saving games, history, replays, stats, leaderboards, export, delete, inactive accounts, legal pages (P1 to P14) | #58 |
| 2026-12-16 | #56 and #58 merged. M6: AI worker, AI bot, headlines, rules assistant, coach graph, evals; pgvector image | #59 |
| 2026-12-17 | #59 merged (M6). CI back to green: vite override for a critical advisory (#61) and a race in the nickname dice (#62). Staging parked behind `STAGING_ENABLED` | #63 |
| 2026-12-18 | #63 merged. The rest of M4: saved games, history, replay viewer, stats, leaderboards, export, delete, inactive-account job, legal pages, `packages/mail` | #64 |
| 2026-12-21 | #64 merged: M4 built and green in CI. Left: a signed-in export test, legal review, grievance mailbox, production email settings | #67 |
| 2026-12-21 | Staging set up on Railway's free plan (Postgres with pgvector on the one volume, Redis without a volume); game server live. Setup steps corrected from the first deploy; the workflow now builds every package the web app needs | #68 |
| 2026-12-22 | #68 merged: staging live with automatic deploys (`STAGING_ENABLED=true`). Both developers finished a game on staging: **M3 done** | #69 |
| 2026-12-29 | #69 merged. Tests for the signed-in data export: the browser download, its content and limit, and nothing about other players | #71 |
| 2026-12-29 | #71 merged. M4 finished except the legal review: the account journey and password reset tested in the browser with real emailed links; replay and table contrast fixed; expired sessions and IP counters deleted nightly; Privacy Policy corrected; bootstrap fills `GRIEVANCE_EMAIL` | #72 |
