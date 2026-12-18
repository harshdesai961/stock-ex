# Milestone 4 plan: game history, privacy rights and legal pages

**Status: proposed 2026-12-14.** Decisions P1 to P4 (section 3) were confirmed by the developers
on 2026-12-14; P5 to P14 are plan defaults, accepted when this plan is approved. Everything else
follows `docs/PROJECT_SPEC.md` sections 7, 8, 10 (screens 2, 9 and 10), 12.3 and 12.4.

**Done when** (spec section 16): a finished game appears in history and replays correctly; export
and delete work end to end.

## 1. What already exists

- **Accounts (M4's first slice, #10 and #12):** Better Auth in Next.js with email and password,
  Google (Discord, Facebook and X switchable), the 18+ confirmation, Turnstile, email
  verification, password reset, `/account` (display name, sign out everywhere). Tables: `users`,
  `sessions`, `accounts`, `verifications`, `rate_limits` and `profiles`
  (`packages/db/src/schema/`). `profiles.last_active_at` is updated when a session is created.
- **Finished games (M2):** at Game Over the room becomes `finished` and the Redis snapshot
  `stockex:game:<code>` holds the settings, the final state with the seed, and `log`, every
  accepted move and timeout in order. A test replays a finished game to exactly its final state.
  The snapshot lives only as long as the room (6 hours) and a same-table rematch replaces it.
- **The engine (M1):** `replay(settings, players, seed, log)` rebuilds any game;
  `projectForPlayer` gives one seat's view; bots' choices are in the log as ordinary actions, so
  a replay needs no bot generator.
- **The web table (M3):** `toTableView` maps a `PlayerView` to the table components; the Market
  Tape lines come from `game-tape.ts`.
- **Background jobs:** BullMQ's `game` queue in the game server (ADR-0012).
- **Email:** nodemailer over SMTP in `apps/web/src/lib/email/` (`docs/EMAIL.md`).
- **Not there yet:** any game table in Postgres, history, replays, stats, leaderboards, export,
  deletion, the inactive-account job, the legal pages, and a stored avatar (spec 8 asks for a
  persistent avatar; `profiles` has no avatar column yet).

## 2. Principles

1. **Postgres is the record; Redis is a cache.** A finished game is written once to Postgres.
   Leaderboard sorted sets in Redis can always be rebuilt from Postgres.
2. **Store inputs, rebuild outputs.** `game_events` keeps the engine's log (each accepted action or
   timeout), not the derived events. The engine rebuilds everything else, as the property tests
   already prove for every game.
3. **Write once, exactly once.** Saving a game is an idempotent job keyed by the game id: a retry,
   a second server or a restart can't save it twice or count a win twice.
4. **Only seated account holders see a game.** History, replays and their API check that the
   signed-in account had a seat in that game. Nothing is public in M4 except the leaderboards.
5. **Guests stay anonymous** (spec 8 and 12.3). A guest's nickname never reaches Postgres.
6. **Deletion really deletes.** Personal data goes; game rows lose their link to the account; a
   game nobody can open any more is deleted.
7. **Money stays integer rupees** in `bigint` columns: net worth can pass ₹214 crore, the limit of
   a 32-bit `integer`.

## 3. Decisions

| # | Decision | Status |
|---|---|---|
| P1 | **Which games are saved:** a finished game is saved only if at least one account holder had a seat. Guest seats are stored as `guest` with their seat number and shown as "Guest 3", never with the nickname. Games with only guests and bots are not saved. | Confirmed 2026-12-14 |
| P2 | **How long games are kept:** while at least one seat still links to an account. When the last such account is deleted, the game (results and move log) is deleted with it. | Confirmed 2026-12-14 |
| P3 | **Leaderboards:** two boards ranked by wins, **all-time** and **this week** (Monday 00:00 IST to Sunday). Only games with at least two people seated (accounts or guests; bots don't count) count towards them. Personal stats count every saved game. | Confirmed 2026-12-14 |
| P4 | **Legal pages:** plain-language drafts written in a PR from `docs/DATA_INVENTORY.md` and the spec, reviewed by both developers, each marked "needs legal review before any commercial launch" (spec 12.4). The grievance contact is a mailbox the developers create, set per deployment with a new `GRIEVANCE_EMAIL` variable (web; required in production). | Confirmed 2026-12-14 |
| P5 | **Saving a game:** at Game Over the server copies everything needed to `stockex:finished:<gameId>` (7-day TTL, so a rematch can't overwrite it) and adds a `persist` BullMQ job with job id `persist:<gameId>`. The job writes `games`, `game_players`, `game_events` and `user_stats` in one transaction, inserting the game with `ON CONFLICT DO NOTHING`; stats and leaderboards change only when that insert happened. On boot, finished rooms re-add their job (the id makes it a no-op if it ran). | Plan default |
| P6 | **Replay checks:** before writing, the job replays the log and compares the result with the final state; a mismatch is logged and the game is not saved. `games.rules_version` records the engine's new `RULES_VERSION` constant, bumped by any rule change that would replay old logs differently; a game saved under an older version shows its results but not its replay. | Plan default |
| P7 | **Replays run in the browser:** after Game Over nothing in a game is secret, so the replay page (a server component that checks the session and the seat; built in place of a separate `/api/games/<id>/replay` route) hands the viewer the settings, seats, seed and log, and the viewer calls the engine's `replay` and `projectForPlayer` and draws each step with the existing `toTableView` and table components. The server does no per-step work. | Plan default |
| P8 | **History and stats are read by Next.js** server components and route handlers straight from Postgres (the web app already connects), with plain links for paging. No TanStack Query yet: nothing on these pages refetches. | Plan default |
| P9 | **Leaderboards are owned by the game server**, the only app with Redis: the `persist` job adds wins to `stockex:lb:wins:all` and `stockex:lb:wins:week:<monday>` (kept 15 days); a public `GET /leaderboards/:board` returns the top 50 with display names and avatars read from Postgres at that moment, so renames and deletions show at once. A deleted account still in a set is skipped and removed. Missing sets are rebuilt from Postgres on boot. | Plan default |
| P10 | **Stats without floats:** `user_stats` stores counts and sums (`games_played`, `wins`, `placement_sum`, `leaderboard_wins`, `best_net_worth`); the average placement is worked out when shown. A win is placement 1, shared placements included. | Plan default |
| P11 | **Account deletion** uses Better Auth's delete-user feature: email-and-password accounts re-enter the password, and every account then confirms through an emailed link valid for one hour (changed while building, from a link for social-only accounts: one flow for everyone, and a borrowed session alone never deletes an account). One transaction (`deleteAccount` in `packages/db`, shared with P13) deletes the user (sessions, provider accounts, profile and stats go by cascade), sets `game_players.user_id` to null (by its `ON DELETE SET NULL`) and deletes the games left with no account seat (P2). The person is signed out everywhere. | Plan default |
| P12 | **Data export:** a "Download my data" button on `/account` returns a JSON file built on the server: account (email, name, verified, created), sign-in methods (provider names only: no hashes or tokens), profile (avatar, 18+ and policy timestamps, last active), sessions (created, expires, IP, browser), saved games (date, settings, own seat, result) and stats. Other players appear only as seat labels, because their names are their data. Limited to 3 an hour per account; `Cache-Control: no-store`. | Plan default |
| P13 | **Inactive accounts:** a daily BullMQ job scheduler in the game server (03:00 IST). An account with no activity for 3 years less 30 days gets one notice email and `profiles.inactivity_notice_at`; 30 days later, if still inactive, it is deleted with `deleteAccount`. Any sign-in, session refresh or saved game updates `last_active_at` and clears the notice. The same run deletes any stray game left with no account seat. To send email from the server, the mailer moves from `apps/web/src/lib/email/` into a small `packages/mail` used by both apps. | Plan default |
| P14 | **Consent at sign-up:** a separate, unticked "I have read the Privacy Policy and agree to the Terms" checkbox next to the 18+ one (spec 12.3: clear and unbundled), checked on the server like the 18+ rule. `profiles` records `policy_version` and `policy_accepted_at`; social accounts confirm on `/account` with the 18+ step; a new policy version asks again at the next visit. | Plan default |

## 4. Data model (`packages/db/src/schema/games.ts`, `stats.ts`)

| Table | Columns | Notes |
|---|---|---|
| `games` | `id` (uuid, the snapshot's `gameId`), `room_code`, `settings` jsonb, `seed`, `rules_version` int, `status` (`finished`), `counts_for_leaderboard` bool, `started_at`, `finished_at` | Index on `finished_at`. Only finished games are written, so `seed` is never secret here. |
| `game_players` | PK (`game_id`, `seat`); `player_id` (the per-room member id the log uses), `kind` (`account`, `guest`, `bot`), `user_id` nullable FK → `users` `ON DELETE SET NULL`, `bot_name`, `bot_level`, `final_cash` bigint, `final_net_worth` bigint, `placement` | Index on `user_id`. The spec's `guest_name` is replaced by `kind = 'guest'` (P1). Account names are joined from `users` at read time, never copied. |
| `game_events` | PK (`game_id`, `seq`); `type` (`ACTION` or `TIMEOUT`), `payload` jsonb (the `LogEntry`), `created_at` | FK → `games` `ON DELETE CASCADE`. The app role gets `INSERT, SELECT` only (ADR-0006's plan), so app code can't edit or delete an entry; deleting a whole game (P2) cascades, which Postgres runs as the table owner. A test proves both. |
| `user_stats` | `user_id` PK FK → `users` `ON DELETE CASCADE`; `games_played`, `wins`, `placement_sum`, `leaderboard_wins` int; `best_net_worth` bigint; `updated_at` | P10. |
| `profiles` (new columns) | `avatar_icon`, `avatar_color` (from the fixed config set, server-checked; spec 8), `policy_version`, `policy_accepted_at` (P14), `inactivity_notice_at` (P13) | Each new field gets a row in `docs/DATA_INVENTORY.md`. |

One migration per PR that changes the schema, generated with `pnpm db:generate`, never edited
after merge.

## 5. Flows

### 5.1 Saving a finished game (game server)

1. The move that reaches `GAME_OVER` is saved and broadcast as today.
2. If a seat belongs to an account (P1), the server writes `stockex:finished:<gameId>`: settings,
   seed, log, final results, `startedAt`, `finishedAt`, and for each seat its member id, kind,
   account id (accounts only), bot name and level. Guest nicknames are left out.
3. It adds the `persist` job (P5). The job Zod-checks its payload and the stored record, replays
   the log (P6), and writes everything in one transaction. An account deleted in the meantime
   is written as a null `user_id`.
4. After the commit it updates the leaderboard sets (P3, P9) and touches `last_active_at` for
   each account seat.
5. The Game Over screen shows **View in history** to account holders.

### 5.2 Screens (web)

| Route | What it shows |
|---|---|
| `/history` | Your stats (games, wins, win rate, average placement, best net worth) and your saved games, newest first, 20 a page: date, players, your placement and net worth, **Replay**. |
| `/history/[gameId]` | Final standings (cash, share value, total), the seed, and the replay viewer. Not found unless you had a seat. |
| Replay viewer | The table as it was after any step: Start, Back, Play / Pause, Forward, End and a slider over the log; the step's Market Tape line ("Period 2 · Round 1: Arjun bought 5,000 …"); a seat picker for whose cards to show (yours by default). Keyboard operable, announced politely, reduced motion respected. |
| `/leaderboards` | Tabs **This week** and **All time**: rank, avatar, display name, wins. |
| Landing, signed in | Small **Recent games** and **Top this week** cards (spec screen 2's full home is M5 polish). |
| `/account` | Avatar picker, **Download my data** (P12), **Delete my account** (P11), the policy confirmation for social accounts (P14). |
| `/privacy`, `/terms`, `/community-guidelines`, `/grievance` | The legal pages (P4), linked from the footer, the sign-up form and the account page. |

### 5.3 Deleting an account

1. **Delete my account** explains what goes and what stays (anonymised results in other players'
   history), then asks for the password or sends the confirmation link (P11).
2. `deleteAccount` runs in one transaction (P11); Better Auth signs the person out everywhere.
3. Leaderboard entries disappear at the next read (P9). Their account id may still sit in a live
   Redis room for up to 6 hours; a game saved after the deletion stores null instead (5.1).

### 5.4 Legal pages

- **Privacy Policy:** each field from the data inventory with its purpose, where it lives, the
  processors and how long it is kept; how to export, correct and delete; how to withdraw consent;
  the grievance contact and how to complain to the Data Protection Board (spec 12.3).
- **Terms of Use:** play money only, never bought, cashed out or exchanged for anything of value
  (spec 1 and 12.4); 18+ accounts; acceptable use; the game and rules are original.
- **Community Guidelines:** chat conduct, mute and report, what moderators may do.
- **Grievance:** the `GRIEVANCE_EMAIL` address and what to include.

The Google OAuth consent screen needs the privacy URL before leaving *Testing*
(`docs/DEVELOPMENT.md` section 4): add it once staging serves the page.

## 6. Tests

| Kind | What it proves | Where |
|---|---|---|
| Unit | Building the finished-game record (guest names left out, no account seat means no record); stats sums; week keys at the IST boundary; export JSON contents (no hashes, tokens or other players' names); the replay viewer's step model | `apps/server/src/**/*.test.ts`, `packages/db/src/*.test.ts`, `apps/web/src/**/*.test.ts` |
| Database integration | `game_events` refuses `UPDATE` and `DELETE` from the app role but goes with its game; `deleteAccount` removes personal rows, nulls seats and deletes games left with no account; `persist` twice writes once and counts once | `packages/db/test/*.int.test.ts` |
| Server integration | A fast-clock game with an account seat finishes, the job saves it, and replaying the saved rows gives the same final standings; a guests-only game saves nothing; the leaderboard endpoint returns names from Postgres and drops deleted accounts; the inactivity job sends one notice, then deletes | `apps/server/test/persist*.int.test.ts` |
| Authorization | Another account, a guest and a signed-out visitor all get not found for a game's page and its replay API | `apps/web` route-handler tests |
| Playwright | Sign up (verification link from the dev outbox), finish a fast bot game, see it in history, open the replay and step to the end (the done-when); download the export; delete the account and be signed out, with sign-in refused afterwards | `apps/web/e2e/account.spec.ts` |
| Accessibility | axe on history, the replay viewer, leaderboards, account and the four legal pages | the same specs |

## 7. Pull requests, about 400 lines each

1. **Plan.** This file and `docs/STATUS.md`. *(This PR.)*
2. **Game tables.** `games`, `game_players`, `game_events`, `user_stats` and the profile columns;
   the migration and the append-only grant; query functions in `packages/db`; the database tests.
3. **Saving finished games.** `RULES_VERSION` in the engine; the finished-game record, the
   `persist` job, stats, `last_active_at`, restart recovery; the server integration tests.
4. **History and stats.** `/history`, the signed-in landing cards, View in history on Game Over;
   the avatar picker on `/account`.
5. **Replay viewer.** The replay API with its seat check, `/history/[gameId]`, the viewer and its
   tests.
6. **Leaderboards.** The sorted sets, the server endpoint and its rebuild, `/leaderboards`.
7. **Export and delete.** P11 and P12 on `/account`, `deleteAccount`, the Playwright account test.
8. **Inactive accounts.** `packages/mail` (with its DECISIONS row; nodemailer moves, nothing new
   is installed), the server's SMTP variables in the schema and `docs/DEVELOPMENT.md`, the daily
   job (P13) and its tests.
9. **Legal pages and consent.** The four pages, the footer, the sign-up checkbox and stored policy
   version (P14), `GRIEVANCE_EMAIL` (`.env.example`, schema, `docs/DEVELOPMENT.md`); the
   updated `docs/DATA_INVENTORY.md` and `docs/THREAT_MODEL.md` rows; the M4 notes in
   `docs/LEARNING.md`.

Each PR keeps `pnpm lint`, `pnpm typecheck`, `pnpm test`, the integration tests and the e2e tests
green, and updates `docs/STATUS.md`. PRs 4, 6 and 9 touch different screens and can be built in
parallel once PR 3 is merged; PR 8 needs PR 7's `deleteAccount`.

## 8. Threat model and data inventory changes

New rows for `docs/THREAT_MODEL.md` (in the PR that builds each):

- **Browser → web (history and replay API):** reading a game you didn't play (IDOR): seat check on
  every read, not found otherwise.
- **Browser → web (export):** someone else's data, or flooding: session only, 3 an hour,
  no-store; nothing from another player except seat labels.
- **Browser → web (delete):** deletion from a stolen session or a forged request: password or
  email confirmation (P11) and Better Auth's Origin check.
- **Browser → server (`/leaderboards`):** scraping or flooding: public data only (names, avatars,
  wins), the existing HTTP rate limit, a strict board enum.
- **Game server → Postgres (`persist`):** a tampered Redis record or job saves a false result:
  Zod checks plus the replay check (P6); append-only `game_events`.
- **Server → email (inactivity notice):** a look-alike phishing email: the notice links only to
  the normal sign-in page and carries no token.

New rows for `docs/DATA_INVENTORY.md`: saved games and seats (the account link, results; guests
as labels), avatar choice, policy version and acceptance time, the inactivity notice time, the
export file (generated on request, never stored), and the leaderboard sets (account ids and win
counts in Redis).

## 9. Not in M4

- **Public replay or share links** and spectating finished games by link: every game stays
  private to its players (principle 4).
- **Your own rank** on a board outside the top 50: the endpoint is public and knows no identity.
- **Deleting sign-ups that never verified their email:** a candidate for P13's job; needs the
  developers' say on how long to wait.
- **The GeoGuessr-style home, the podium animation and candle charts:** M5.
- **The post-game coach** (`game_reviews`, spec 9.4): M6, deleted with the account like the rest.
- **A moderator screen for chat reports** (still queued from M2).
