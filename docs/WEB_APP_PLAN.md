# Milestone 3 plan: a playable web app and staging

**Status: approved 2026-12-14.** Decisions W1 to W4 (section 3) were confirmed by the developers
on 2026-12-14; W5 to W10 were accepted when this plan was approved (#53). Everything else follows
`docs/PROJECT_SPEC.md` sections 2, 10, 11 and 15.

**Done when** (spec section 16): the Playwright multiplayer test passes locally and both
developers finish a game against each other on staging.

## 1. What already exists

- **Game server (M2, done):** rooms, chat, game start, moves, timers, bots, presence, game over and
  rematch over Socket.IO, with typed acknowledgements. Contracts are in `packages/shared`
  (`socket.ts`, `room.ts`, `game.ts`). Each socket gets its own `game:state`
  (`{ view, timer, control }`) and `game:events`; `docs/GAME_SERVER_PLAN.md` describes them.
- **Web app:** the landing page with a practice round, How to Play, sign-in, the room panel
  (create, join by code) and the room lobby (`/room/[code]`: seats, spectators, chat, kick,
  leave), all on the real server.
- **Game table:** the full layout (`src/components/table/`) drawn from a `TableView` contract
  (`src/lib/table-view.ts`), on sample data only, previewed at `/dev/table`.
- **Socket client:** one connection per tab with a fresh 5-minute token for every attempt
  (`src/lib/game-socket.ts`).
- **Tests:** a Playwright smoke test with axe (`apps/web/e2e/smoke.spec.ts`); unit tests for the
  table helpers.
- **Not there yet:** a mode select screen, host controls for settings and bots in the lobby, the
  table on real games, the decision dialogs, game over, and any deployment.

## 2. Principles

1. **The client only displays and asks.** Every number on the table comes from the server's
   `game:state`. Buttons are enabled from the view's `legal` actions, never from rules
   re-implemented in the browser. The engine package is imported only for constants and types.
2. **One source of truth per screen.** The room page holds the latest `room:state`; the table holds
   the latest `game:state`. A message older than the one held (lower `version`) is ignored.
3. **Every move is safe to resend.** Each click makes a random `actionId` and names the version it
   was made against, so a double click or a resend after a reconnect is applied at most once.
4. **The table components stay as built.** A pure mapper turns `PlayerView` into `TableView`; the
   components keep their props, and `/dev/table` keeps working on sample data.
5. **Accessible from the start.** Dialogs trap focus and close on Escape; timers are announced
   politely; colour is never the only signal (spec 10). Full polish is M5.

## 3. Decisions

| # | Decision | Status |
|---|---|---|
| W1 | **Staging hosting:** web on Vercel; game server, Postgres and Redis on Railway, in a Singapore region. Railway's Redis is a plain Redis, so it runs with a password and `maxmemory-policy noeviction` (BullMQ). The AI worker joins in M6. | Confirmed 2026-12-14 |
| W2 | **Staging addresses:** the providers' own domains (`*.vercel.app` and Railway's subdomain). A custom domain arrives with production at M7. The socket token travels in the handshake, not a cookie, so two domains work. | Confirmed 2026-12-14 |
| W3 | **Bot games go straight to the table:** Start Game on the mode select creates a private room, seats the chosen number of bots at the chosen level and opens the market, with no stop in the lobby. | Confirmed 2026-12-14 |
| W4 | **Casual public rooms come after M3:** quick-join Play and the All rooms list need a server-side room index; they follow with M5's polish. M3's Play button opens the mode select. | Confirmed 2026-12-14 |
| W5 | **Live game state in a small Zustand store** (the spec's choice), one per table page, fed only by `game:state` and `game:events`. TanStack Query waits for M4's REST data. | Accepted 2026-12-14 (#53) |
| W6 | **Bot games from the client:** Start Game sends `room:create` (private), `room:addBot` for each bot and `room:start`, through the existing events; no new server event. The 3-second countdown shows over the table. | Accepted 2026-12-14 (#53) |
| W7 | **Server clock:** the table lines its countdown ring up with `presence:ping`'s `serverTime`, so a wrong computer clock can't shorten or stretch a turn on screen. | Accepted 2026-12-14 (#53) |
| W8 | **One room page:** `/room/[code]` shows the lobby during `lobby` and `countdown`, and the table during `playing` and `finished`, switching on `room:state`. A refresh lands back on the right screen. | Accepted 2026-12-14 (#53) |
| W9 | **A fast test clock for end-to-end tests:** a `GAME_CLOCK=fast` server setting (short turns, decisions, grace and bot delay) that the server refuses when `NODE_ENV=production`, so the Playwright test can finish a game in under a minute. | Accepted 2026-12-14 (#53) |
| W10 | **Staging deploys from CI:** a GitHub Actions workflow on every merge to `main` runs the migrations (migration role), deploys the server to Railway and the web app to Vercel, then checks `/health`. Staging secrets live in a GitHub `staging` environment. | Accepted 2026-12-14 (#53) |

## 4. Screens and flows

### 4.1 Landing and mode select

- **Play** opens `/play`, the mode select (W4).
- **Mode select** (spec 10, screen 3): tabs **Bots**, **Casual** and **Ranked**; the last two are
  disabled with "coming soon". The Bots tab has an Easy / Medium / Hard segmented control, a
  player count (2 to 6, including you) and a big **Start Game** (W3, W6). A guest without a
  nickname is asked for one first, as the room panel does today.
- **Create private game** and **Join by code** keep working as they do now.

### 4.2 Lobby

- Host-only controls for the settings the server already accepts (`room:updateSettings`: seats,
  periods, starting cash, turn time, house rules) and for bots (`room:addBot` with a level,
  `room:removeBot`); read-only for everyone else.
- **Open the Market** (`room:start`) and **Cancel** (`room:cancelStart`) for the host, with the
  3-second countdown shown to all.

### 4.3 Table

- The mapper fills `TableView` from `PlayerView`, `timer` and `control`: traders in seat order,
  company tiles, the viewer's hand, the turn ring, bot and AFK badges.
- **Trade dialog** (spec 10): quantity chips and slider, total and cash after, options the view
  says are unavailable disabled with the reason. **Pass** and **Play windfall** buttons.
- **Interrupt dialogs** for a rights offer, a Chairman or Director withdrawal and Share Suspended,
  each with the timer and what happens if it runs out.
- **AFK:** a banner on your own seat with **Take back control** (`game:takeBackControl`); your own
  moves are refused until then, as the server enforces.
- **Market Tape** from `game:events`; **Table Chat** as in the lobby.
- **Reconnects:** on `disconnect` the table shows "Reconnecting…"; on reconnect it rejoins the
  room, gets `game:state` and resends any move still waiting for a reply, with the same
  `actionId`. An `unavailable` reply (the server is restarting) is treated the same way.

### 4.4 Game over

A functional screen for M3 (the podium animation is M5): final standings with cash, share value
and total, the seed, and for the host **Rematch same table** and **Back to lobby**
(`room:rematch`); **Home** for everyone.

## 5. Staging

Steps for the developers. Accounts, tokens and secrets stay with them; PR 8 adds the workflow and
the docs, and nothing is deployed by hand:

1. Create a Railway project in a Singapore region with Postgres, Redis (password on,
   `maxmemory-policy noeviction`) and the game server from `docker/app.Dockerfile`.
2. Create a Vercel project for `apps/web`.
3. Set the staging variables (names in `.env.example`) in Railway and Vercel; `WEB_URL` on the
   server is the stable staging web address, so its Origin allowlist accepts only that site.
4. Add the deploy tokens to a GitHub `staging` environment; the workflow (W10) does the rest.
5. Staging uses its own secrets and database, test accounts only, never real user data (spec 11).

`docs/DEPLOYMENT.md` gets the full steps, the variables and how to roll back.

## 6. Tests

| Kind | What it proves | Where |
|---|---|---|
| Unit | The mapper (every phase, spectator and player, AFK), the store ignoring stale versions, move resends keeping their `actionId`, the clock offset | `apps/web/src/**/*.test.ts` |
| Playwright multiplayer | Two browsers: one creates a private room, the other joins by code; the host adds a bot and opens the market; each player buys or passes through the UI and sees only their own cards; one refreshes mid-game and gets the seat back; the game reaches Game Over (fast clock, W9) and Rematch appears for the host | `apps/web/e2e/multiplayer.spec.ts` |
| Playwright bots | Mode select → Start Game lands on a running table | `apps/web/e2e/bots.spec.ts` |
| Accessibility | axe on the mode select, lobby (host and guest) and table, with no violations | the same specs |

## 7. Pull requests, about 400 lines each

1. **Plan.** This file and `docs/STATUS.md`. *(This PR.)*
2. **Game state on the client.** Zustand (with its DECISIONS row), the table store, the
   `PlayerView → TableView` mapper, the server clock offset, and their unit tests.
3. **The table on real games.** `/room/[code]` switches between lobby and table (W8); trades,
   pass and windfalls with resend-safe moves; the turn ring; reconnects.
4. **Decisions and presence.** The interrupt dialogs, AFK banner and Take back control,
   spectators' view.
5. **Lobby controls and game over.** Host settings and bots in the lobby; the game over screen
   and both rematch modes.
6. **Mode select and bot games.** `/play`, Start Game straight to the table (W3, W6), Play on the
   landing page.
7. **End-to-end tests.** The fast test clock (W9, with its env variable in `.env.example`, the
   schema and `docs/DEVELOPMENT.md`), the multiplayer and bot Playwright tests, axe.
8. **Staging.** The deploy workflow (W10), `docs/DEPLOYMENT.md`, the owner checklist; then both
   developers play a game on staging (the done-when).

Each PR keeps `pnpm lint`, `pnpm typecheck`, `pnpm test` and the e2e smoke test green, and
updates `docs/STATUS.md`.

PRs 1 (#53) and 2 (#54) were reviewed on their own. At the developers' request, PRs 3 to 8 were
then built together as one pull request. Two small server changes came with them:
- `game:state` now carries the game's `startedAt`, so the table clock survives a refresh;
- the `GAME_CLOCK` setting gives the fast test clock (W9).

## 8. Not in M3

- **Casual public rooms and the All rooms list** (W4).
- **The reveal animation, candle charts, coach marks and layouts at all six widths:** M5.
- **Match history, replays, profiles and stats:** M4.
- **The AI worker, LLM bots, the rules assistant and the coach:** M6.
- **Production, a custom domain, Sentry and uptime monitoring:** M7.
