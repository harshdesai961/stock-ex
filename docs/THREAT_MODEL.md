# Threat model

**Version:** M0 (2026-10-26). Updated at the end of every milestone.

## What we protect

| Asset | Why it matters |
|---|---|
| Hidden game information (hands, deck order, seed) | Leaking it breaks fairness, the core of the game |
| Game integrity (cash, holdings, turn order) | Double-spends or out-of-turn moves ruin games |
| Account data (from M4): email, password hash, Google ID | Personal data under DPDP / GDPR |
| Secrets (auth secret, socket token secret, DB/Redis passwords) | Unlock everything above |
| Availability of the game server | Live games are lost if it falls over |
| The repository and CI pipeline | A malicious change could reach production |

## Who might attack

Curious or cheating players (most likely), spammers and griefers in chat, opportunistic bots (credential stuffing, sign-up spam), supply-chain attackers via npm packages or GitHub Actions, and our own mistakes (committed secrets, debug tools left on).

## Trust boundaries

```mermaid
flowchart LR
  B[Browser<br/>untrusted] -- HTTPS --> W[Web app]
  B -- WSS --> S[Game server]
  W -- app role --> P[(Postgres)]
  S -- app role --> P
  S --> R[(Redis)]
  S -- ai queue --> AW[AI worker<br/>FEATURE_AI]
  AW --> R
  AW -- app role, rule_chunks --> P
  AW -- HTTPS, API key --> M[Model provider<br/>third party]
  CI[CI / developer laptops] -- migration role --> P
  NPM[npm / GitHub Actions] -. code .-> CI
```

## STRIDE by boundary

| Boundary | Threat | Control | OWASP 2025 | Status |
|---|---|---|---|---|
| Browser → web | XSS via injected script | Nonce CSP with `strict-dynamic`, React escaping, `dangerouslySetInnerHTML` banned by lint | A05 | ✅ M0 |
| Browser → web | Clickjacking | `frame-ancestors 'none'`, `X-Frame-Options: DENY` | A02 | ✅ M0 |
| Browser → web | Third-party frames | Only `https://challenges.cloudflare.com` (Turnstile) may be framed (`frame-src`) | A02 | ✅ M4 |
| Browser → web auth (/api/auth/*) | Password guessing, credential stuffing | Better Auth rate limits stored in Postgres: sign-in 5/min, sign-up 5/10 min, reset requests 3/15 min, verification resends 3/5 min per IP; scrypt hashing; one generic "email and password don't match" message | A07 | ✅ M4 |
| Browser → web auth | Sign-up spam and email bombing | Cloudflare Turnstile on sign-up and reset requests, verified server-side; email verification before any session | A07 | ✅ M4 |
| Browser → web auth | Under-18 accounts | 18+ flag required by a server hook (not just the form); social accounts confirm on /account; timestamp stored | (spec 8) | ✅ M4 |
| Browser → web auth → Google | Pre-account takeover (attacker registers a victim's email with a password, victim later uses Google) | Accounts are linked only when Google says the email is verified **and** the local account has confirmed its email (`requireLocalEmailVerified`); different emails never link | A07 | ✅ M4 |
| Browser → web auth → Google | Login CSRF / forged OAuth callback | Better Auth signs a one-time `state` (stored in Postgres) plus PKCE on every sign-in; unknown or reused state is rejected; `/sign-in/social` limited to 10/min per IP | A01/A07 | ✅ M4 |
| Web → Postgres | Leaked DB dump exposes Google tokens | OAuth access/refresh tokens encrypted at rest (`encryptOAuthTokens`); provider photo URL not stored | A04 | ✅ M4 |
| Browser → web auth | Account probing (which emails exist) | Sign-up and reset requests answer the same either way; the real owner gets an email instead | A07 | ✅ M4 |
| Browser → web auth | CSRF on auth endpoints | Better Auth rejects POSTs whose Origin isn't `WEB_URL` (tested: 403); httpOnly SameSite=Lax cookies, Secure in production | A01 | ✅ M4 |
| Browser → web auth | Stolen session after a password reset | All sessions revoked on reset; "sign out on every device" on /account; server-side sign-out | A07 | ✅ M4 |
| Web → SMTP | Links or addresses leak via logs | Email errors log only an error code; dev console masks the address; the dev outbox `.dev-mail/` is git-ignored and used only without SMTP outside production | A09 | ✅ M4 |
| Web → SMTP | Password sent in clear | `requireTLS` on port 587, TLS from the start on 465; only a mail server on the same machine may go without (tested) | A04 | ✅ M4 |
| Browser → server | Cross-origin calls from other sites | CORS allowlist = `WEB_URL` only; sockets: `allowRequest` refuses any other Origin before the WebSocket upgrade, and the auth middleware checks it again | A02 | ✅ M0 (HTTP), M2 (sockets) |
| Browser → server | Request flooding | HTTP: `@nestjs/throttler` 120 req/min/IP. Sockets: 40 connections/min per IP and 120 events/10 s per user (Redis, shared by all instances), 60 events/10 s per socket (in memory); over the limit the event is refused with `rate_limited`, and a socket sending twice its limit is disconnected. Chat and room limits come with those slices | A06 | ✅ M0 (HTTP), M2 (sockets) |
| Browser → server | Oversized or malformed socket messages | `maxHttpBufferSize` 16 KB; WebSocket transport only; every payload Zod-checked in its handler, answered with a typed `bad_request` | A05/A06 | ✅ M2 |
| Browser → server | Spoofed identity in payloads | Identity only from the verified socket token, checked on every connection and reconnection and stored in `socket.data.identity`; handlers never read identity from a payload | A01/A07 | ✅ M2 |
| Browser → server | Spoofed client IP to dodge limits | `X-Forwarded-For` ignored unless `TRUST_PROXY=true`, then only its last entry (the one our proxy added) | A06 | ✅ M2 |
| Browser → web (`/api/socket-token`) | Another site obtains a token for a visitor | Origin must equal `WEB_URL` (403 otherwise); token only in the response body, which other sites can't read; `Cache-Control: no-store` | A01 | ✅ M2 |
| Browser → web (`/api/socket-token`) | Forged or stolen socket token | HS256 with the 32-byte `SOCKET_TOKEN_SECRET`, algorithm pinned (no `alg: none`), issuer + audience checked, 5-minute lifetime enforced from `iat` as well as `exp`, Zod-checked claims, never written to storage or logs | A04/A07 | ✅ M2 |
| Browser → web (`/api/socket-token`) | Guest takes over an account's seat, or another guest's | Guest ids are 128 random bits with a `g_` prefix that account ids may never use; kept in an httpOnly, SameSite=Lax cookie (`__Host-` and Secure in production) | A01 | ✅ M2 |
| Browser → web (`/api/socket-token`) | Token-request flooding | Body capped at 256 bytes and Zod-checked; a token is useless without a connection, and the game server allows 40 connections/min per IP | A06 | ✅ M2 |
| Browser → server | Reading hidden cards | `projectForPlayer` is the only output path; leak tests | A01 | ⏳ M1/M2 |
| Browser → server | Race to double-spend | Per-room queue + `stateVersion` + idempotency keys | A06 | ✅ M2: room and game changes run one at a time per room (in-process queue) and are saved with a Redis compare-and-set, so two servers can't both apply a change. `game-concurrency.int.test.ts` sends moves from two instances at once: the same move 20 times is applied once, 20 different moves for one version give one success, and two players can't both take the bank's last shares. Planting a blind overwrite in place of the compare-and-set fails it |
| Browser → server (rooms) | Guessing room codes to join private games | 5 characters from a 29-letter alphabet picked with `crypto.randomInt` (~20 million codes); joining is rate-limited with every other event; codes expire with the room | A01 | ✅ M2 |
| Browser → server (rooms) | Acting for someone else (kick, seat changes) | Every room event uses only `socket.data.identity`; payloads carry a room code or an opaque per-room member id, never an account or guest id; only the host may kick, and not themselves | A01 | ✅ M2 |
| Browser → server (rooms) | Learning other players' account or guest ids | Room broadcasts carry display names and random per-room member ids only; ids stay in the server's Redis copy | A01 | ✅ M2 |
| Browser → web (`/room/<code>`) | Room pages indexed, or a crafted code injecting content | Code checked against the room-code schema before anything renders (not-found otherwise); `noindex, nofollow`; all room text comes from the server's `room:state` and is rendered by React, never as HTML | A03/A05 | ✅ M2 |
| Browser → server (chat) | Impersonation (sending as the host or "Admin") | The sender's name and member id come from the server's copy of the room; the payload may contain only `text` (strict schema) | A01 | ✅ M2 |
| Browser → server (chat) | XSS or hidden text in messages | Rendered by React as plain text, never as HTML; control, zero-width and bidi-override characters replaced before storing; 200-character limit | A03/A05 | ✅ M2 |
| Browser → server (chat) | Spam and abuse | 8 messages / 10 s per person (Redis); members only; English profanity masked server-side (`obscenity`); per-viewer mute; reports queued for moderators | A06 | 🟡 M2: no moderator review screen yet, and no Hindi/Hinglish word list |
| Browser → server (chat) | False or flooding reports | Only for a message still in that room's history, never your own; counted in the per-socket and per-user event limits; the queue is capped at 1,000 and expires after 30 days | A06 | ✅ M2 |
| Browser → server (games) | Non-host starts or stops the game; a socket sees another player's hand or the seed | Host checked from the socket identity; the viewer for each socket comes only from its verified identity and seat, and every `game:state` and `game:events` payload is that viewer's `projectForPlayer` / `projectEvents` projection; `apps/server/test/game-leak.int.test.ts` plays a whole game and searches every message each socket receives (no other hand before the reveal, no seed before Game Over, no generator state, no account or guest ids) | A01 | ✅ M2 |
| Redis → game server (BullMQ jobs) | A tampered or malformed job payload makes the server act on the wrong room, seat or version | Payloads are Zod-checked on the way out of Redis (`packages/shared/src/jobs.ts`) and a bad one is dropped, not retried; a job only names a room, a version and a bot seat, and the server rechecks all three (room playing, version current, seat really a bot) before the engine applies anything; Redis needs a password and is never exposed to browsers | A08 | ✅ M2 |
| Browser → server (games) | A non-host restarts the table, or a rematch throws away a live game | `room:rematch` is host-only (checked from the socket identity) and only after Game Over; `{ mode }` is a strict enum | A01 | ✅ M2 |
| Game server restart or deploy | Live games lost, a move half-applied, or a timer lost | Every change is saved (compare-and-set) before anyone is told; timers, bots and the away check are BullMQ jobs in Redis, re-added on boot; on shutdown the server answers new events `unavailable`, lets running jobs and handlers finish, then closes, and another instance carries on (tested: a pending timer fires on the other server) | A04 | ✅ M2 |
| GitHub Actions → staging (deploy) | A pull request (or a fork's) runs with the staging secrets, or a tampered CLI deploys something else | `deploy-staging.yml` runs only after CI passes for a push to `main` in this repository (`workflow_run` checks the event and head repository), checks out exactly the tested commit, reads secrets from the GitHub `staging` environment, and runs the Railway and Vercel CLIs at pinned versions; actions are pinned by SHA | A08 | ✅ M3 |
| Game server configuration | The test-only fast clock (`GAME_CLOCK=fast`) reaches production and turns become seconds long | The server refuses to start with `GAME_CLOCK=fast` when `NODE_ENV=production` (unit-tested) | A05 | ✅ M3 |
| Browser → web app (moves) | A double click or a resend after a dropped connection spends cash twice | Each move carries a random `actionId` made once; a resend reuses it and the server answers from its record (M2); the client sends one move at a time | A04 | ✅ M3 |
| Browser → server (games) | Someone takes over another player's seat from its stand-in bot, or a player keeps acting while a bot plays their seat | `game:takeBackControl` carries no seat (strict empty schema) and only ever acts on the socket's own seat; a person's own moves are refused while a bot plays the seat; the `afk` job only names a member and a time, and acts only if that member is still away since that time; `game-presence.int.test.ts` covers spectators and refused moves | A01 | ✅ M2 |
| Browser → server (games) | A player moves for another seat, a spectator moves, a stale or replayed move is applied twice | Moves carry no player field (strict schema); the mover is the socket's own seat; the engine checks turn and version; `actionId` resends get their first reply and change nothing; `game-auth.int.test.ts` covers each case | A01/A04 | ✅ M2 |
| Browser → server (rooms) | Non-host changes settings, adds or removes bots, or sets values the engine would reject | Host checked from the socket identity in the rule itself; strict Zod schemas whose limits come from the engine; bots never become host, and a room left with only bots closes; bots share the 20-a-minute budget with new rooms | A01/A06 | ✅ M2 |
| Browser → server (rooms) | Room spam filling Redis | 20 new rooms/min per person; rooms expire after `ROOM_TTL_SECONDS` without activity and are deleted when the last member leaves; spectators capped at 10 | A06 | ✅ M2 |
| Server → client | Error details leak internals | Global exception filter returns `{code, message}`; 5xx messages hidden | A10 | ✅ M0 |
| Apps → Postgres | SQL injection | Drizzle parameterised queries; DDL quoting via `format(%I, %L)` | A05 | ✅ M0 |
| Apps → Postgres | Compromised app alters schema | App role has data privileges only; healthcheck verifies | A01/A08 | ✅ M0 |
| Apps → Redis | Unauthenticated access | `requirepass`, bound to 127.0.0.1 locally | A02 | ✅ M0 |
| Browser → server (`/api/rules/ask`) | Prompt injection: the question tries to override instructions or reveal the system prompt | Question 3 to 300 characters, strict Zod schema; passed as delimited data with `<` and `>` neutralised; fixed system prompt with nothing secret in it; answers only from retrieved chunks, and a reply citing a chunk it wasn't given is retried once, then replaced by search results; rendered as React text; the assistant has no game state and no tools; 404 when `FEATURE_AI` is off (`rules.test.ts`, `ai.int.test.ts`) | A05 · LLM01, LLM07 | ✅ M6 |
| Browser → server (`/api/rules/ask`) | Cost exhaustion ("denial of wallet") | 5 questions/min per client IP (Redis; `req.ip` honours `TRUST_PROXY`), plus the global HTTP limit; model answers cached 24 h under a hash of the normalised question; in the worker, 60 calls/min and `AI_DAILY_CALL_BUDGET` (2,000) per day across all features and 300 per game, token limits and timeouts on every call; over budget, slow or down, the server answers with full-text search and no model call. A spending cap at the provider is the developers' job when they create the key | A06 · LLM10 | ✅ M6 (provider cap: owner) |
| Server → AI worker → model provider | Personal data or hidden cards reach a third party | Only the AI worker holds the keys; a bot gets its own seat's `projectForPlayer` view, with names replaced by "You" / "Player N" and member ids by seat labels (`redactView`), checked against `botViewSchema` on the server before it is queued (a view that fails plays as Hard); no chat, account or guest ids; headlines get company names and prices only; the coach runs only on finished games, when everything is public; `ai.int.test.ts` searches every bot job for names and ids. LangSmith tracing is never turned on | A01 · LLM02 | ✅ M6 |
| AI worker → engine | Model output trusted blindly (an illegal move, invented numbers) | Every reply is parsed with Zod; the worker checks a proposal against the view's legal actions (one retry with the reason, then the Hard bot); the server applies it through the engine at the same version like any move, and plays Hard if the engine refuses; coach reviews are refused if they contain a number not in the facts or cite a passage they weren't given, then replaced by a template (`graph.test.ts`, `coach.test.ts`, `game-rules.test.ts`) | A08 · LLM05, LLM06, LLM09 | ✅ M6 |
| Repo → retrieval index | Poisoned or injected content in the index | Only two reviewed files are ingested (`docs/rules/rules.md` and the How to Play page, by `pnpm ai:ingest`); user text is never indexed or stored; chunks carry a content hash and the embedding model, and vectors from another model are never compared | A08 · LLM04, LLM08 | ✅ M6 |
| Game server ↔ AI worker (`ai` queue) | A tampered job or reply makes the worker act on something else, or the server act on a bad reply | Jobs are Zod-checked by the worker (`aiJobSchema`, strict) and replies by the server (`aiBotResultSchema`, `aiHeadlinesResultSchema`, `rulesAnswerSchema`); a bad reply is treated as no reply; the server's wait has a deadline and happens outside the room's queue; Redis needs a password | A08 | ✅ M6 |
| AI worker → table (`game:botThought`, `game:headlines`) | Model text that is abusive, misleading or carries markup | Thoughts ≤ 140 characters and headlines ≤ 100 (Zod); both go through the chat profanity filter on the server; rendered by React as text; a thought is shown only when the AI's own move was played; headlines are prompted to stay fictional and fall back to templates | A05 · LLM05 | ✅ M6 |
| Browser → web app (history, replays) | Someone opens another person's game by guessing or changing its id | Every read joins `game_players` on the session's own account id; a game you had no seat in is "not found", like one that doesn't exist; ids are random UUIDs; `history.int.test.ts` checks that another account gets nothing | A01 | ✅ M4 |
| Browser → web app (replays) | Hidden information leaks through a replay | Only finished games are saved, and after Game Over every hand is public anyway; guests are stored as "Guest 3", never by nickname; the log is Zod-checked before the engine replays it | A01/A04 | ✅ M4 |
| Browser → web app (`/api/account/export`) | Another site reads or triggers someone's export; scraping | Account from the session cookie only; a GET that changes nothing; no CORS headers, so other origins can't read it; `Cache-Control: no-store`, `Content-Disposition: attachment`; 3 an hour per account (a counter in `rate_limits`) | A01/A06 | ✅ M4 |
| Browser → web app (delete account) | A borrowed or stolen session deletes the account, or a forged request does | Email accounts re-enter their password; every account confirms through an emailed link valid for 1 hour, which needs the session too; Better Auth's Origin check on the POST; one transaction deletes everything (P11) | A01/A07 | ✅ M4 |
| Game server → Postgres (saved games) | A corrupted or edited finished-game record becomes history or inflates stats | The record is Zod-checked and replayed with the engine before saving, and the results compared; saved once (insert-or-nothing); `game_events` is append-only for the app role (UPDATE, DELETE and TRUNCATE revoked by the migration and by `db:roles`) | A08 | ✅ M4 |
| Browser → server (`/api/leaderboards/:board`) | The public leaderboard exposes account ids or private data; win farming | Rank, display name, avatar and wins only; the board name is Zod-checked; cached 30 s; only games with two or more people count (P3); rebuilt nightly from Postgres, so deleted accounts drop off | A01/A04 | ✅ M4 (farming: community guidelines) |
| Game server → SMTP (inactivity notice) | The notice leaks data or is copied as a phishing lure | It links only to `/login`, with no token; sent before the account is marked, so a failure is retried; logs keep only an error code, never the address | A09 | ✅ M4 |
| Logs | Secrets / PII in logs | pino redaction of auth headers, cookies, passwords, tokens, emails (tested) | A09 | ✅ M0 |
| Config | App runs with missing/weak secret | Zod env validation at boot; secrets ≥ 32 bytes; CHANGE-ME rejected | A02/A04 | ✅ M0 |
| Repo | Secret committed | gitleaks pre-commit (fails closed) + CI scan of new commits | A03/A08 | ✅ M0 |
| Repo | Malicious dependency / action | Lockfile + `--frozen-lockfile`, pinned versions, install scripts blocked except approved, Dependabot, `pnpm audit`, dependency review, actions pinned to SHAs | A03 | ✅ M0 |
| Repo | Unreviewed change on `main` | Ruleset: PR + 1 approval + green checks (owner applies, see CONTRIBUTING) | A08 | ⏳ owner |
| Claude Code | AI reads secrets | `.claude/settings.json` deny rules for `.env*` (except `.env.example`) | A02 | ✅ M0 |

## Accepted risks (M0)

- Local development uses HTTP on localhost; HTTPS/HSTS apply in staging/production.
- `'unsafe-eval'` and inline styles are allowed in **development only** (Next.js dev tooling needs them).
- The production Docker image is not yet slimmed (it contains dev dependencies); fixed before M7.

## Next update (M1)

Engine-level threats: predictable shuffles (seeded PRNG with a server-generated 256-bit seed), state mutation on rejected actions (all-or-nothing tests), projection leaks (JSON-scan tests).
