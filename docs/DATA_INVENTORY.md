# Data inventory

Every piece of personal data we hold: purpose, where it lives, who processes it, and how long we keep it.
Required by the DPDP Act 2023 / DPDP Rules 2025 and good GDPR practice. **Update this file in the same PR that adds a field.**

**Version:** M4 (2026-12-29): saved games, stats, leaderboards, avatars, policy acceptance and the inactive-account job; expired sessions, links and rate-limit counters are now deleted nightly.

## Guests (from M2)

| Data | Purpose | Where | Retention |
|---|---|---|---|
| Nickname (≤ 10 chars) | Shown to players at the table | Inside the 5-minute socket token; Redis room snapshot `stockex:room:<code>` with the guest id (the id is never sent to other players) | Token: 5 minutes. Room: TTL (6 hours after last activity); finished guest games are anonymised |
| Random guest id (`g_` + 128 random bits) | Reconnect to your seat after a refresh | Browser cookie `stock-ex.guest` (`__Host-stock-ex.guest` in production), httpOnly, strictly necessary; inside the socket token | 24 hours, renewed when you play |
| Socket token (signed; carries the guest id or account id and the display name) | Prove who you are to the game server | Browser memory only, never stored | 5 minutes |
| Last nickname used | Fill it in when you open a room or invite link in the same tab | Browser `sessionStorage` (`stock-ex.nickname`), this tab only; never a token | Until the tab closes |
| Lobby theme and sound on/off (not personal data) | Remember how you like the table | Browser `localStorage` (`stock-ex.lobby-theme`, `stock-ex.sound`); never sent to us | Until you clear site data |

Guests provide no email, phone, birth date, location or contacts.

## Accounts (from M4, 18+ only)

| Data | Purpose | Where | Processor | Retention |
|---|---|---|---|---|
| Table chat messages (text, display name, per-room member id, time) | Show the conversation, including to people who join later | Redis `stockex:room:<code>:chat`, last 50 per room | Hosting Redis provider | Room TTL (6 hours after last activity); deleted when the room closes |
| Chat reports (the message, room code, the sender's and reporter's account or guest id, time) | Moderation of abuse (spec 6, community guidelines) | Redis `stockex:chat:reports`, at most 1,000 | Hosting Redis provider | 30 days |
| Account id and display name while in a room | Seat you and show your name at the table; give your seat back after a refresh | Redis `stockex:room:<code>` (the account id is never sent to other players) | Hosting Redis provider | Room TTL (6 hours after last activity), or until the room closes |
| Email | Sign-in, verification, password reset, breach notices | Postgres `users.email` | Hosting DB provider; the SMTP provider in `SMTP_HOST` | Until account deletion; inactive 3 years → deleted after notice |
| Password hash (scrypt) | Sign-in | Postgres `accounts.password` (Better Auth) | Hosting DB provider | Until deletion |
| Social account ID and OAuth tokens (Google; Discord, Facebook, X when switched on) | Social sign-in. Tokens are encrypted at rest and not used for anything else; the provider's name is tidied to our display-name rules and its profile-photo URL is discarded | Postgres `accounts` | That provider (identity provider) | Until deletion |
| Sessions: IP address, browser user agent, expiry | Keep you signed in; "sign out on every device"; abuse investigation | Postgres `sessions` | Hosting DB provider | Until it is revoked, or the nightly job after it expires (7 days, refreshed daily) |
| Verification and reset tokens | Confirm email ownership; reset a password | Postgres `verifications` (reset) or signed into the link (verification) | Hosting DB provider; the SMTP provider carries the link | 24 hours (verification), 1 hour (reset); one use; expired rows are deleted nightly |
| Rate-limit counters (key = IP + route) | Slow down password guessing and email spam | Postgres `rate_limits` | Hosting DB provider | Deleted by the nightly job a day after the last use |
| Last active time | Inactive-account deletion after 3 years (spec 12.3) | Postgres `profiles.last_active_at` | Hosting DB provider | Until deletion |
| Display name | Shown in games and leaderboards | Postgres `users.name` | Hosting DB provider | Until deletion (game history anonymised) |
| Avatar choice (one of 8 icons × 6 colours) | Shown on leaderboards | Postgres `profiles.avatar_icon`, `avatar_color` | Hosting DB provider | Until deletion |
| Age confirmation timestamp | Proof of 18+ confirmation | Postgres `profiles.age_confirmed_at` | Hosting DB provider | Until deletion |
| Policy acceptance (version and time) | Proof the person accepted the Privacy Policy and Terms (P14) | Postgres `profiles.policy_version`, `policy_accepted_at` | Hosting DB provider | Until deletion |
| Inactivity notice time | The inactive-account job: deletion 30 days after the notice unless the person comes back (P13) | Postgres `profiles.inactivity_notice_at` | Hosting DB provider; the SMTP provider carries the notice | Cleared at the next sign-in; until deletion |
| Delete-account link token | Confirm "Delete my account" (P11) | Postgres `verifications` | Hosting DB provider; the SMTP provider carries the link | 1 hour; one use |
| Export rate-limit counter (key = `export:` + account id; a count and a time) | At most 3 downloads an hour | Postgres `rate_limits` | Hosting DB provider | Deleted by the nightly job a day after the last use |
| Saved games: seat, account id, final cash, net worth and placement; the game's settings, seed and move log (guests as "Guest N", never their nickname) | Match history, replays, stats | Postgres `games`, `game_players`, `game_events` | Hosting DB provider | While at least one seat links to an account (P2): deleting an account unlinks its seats, and games left with no account are deleted |
| Stats (games, wins, placement sum, best net worth) | The stats on `/history` | Postgres `user_stats` | Hosting DB provider | Until deletion |
| Finished-game record (account ids, guest labels, results, move log) | Hand the game from the game server to the `persist` job | Redis `stockex:finished:<gameId>` | Hosting Redis provider | Deleted once saved; at most 7 days |
| Leaderboard wins (account id → wins) | All-time and weekly leaderboards (P3) | Redis `stockex:lb:wins:all`, `stockex:lb:wins:week:<date>` | Hosting Redis provider | Rebuilt nightly from Postgres, so deleted accounts drop off; weekly boards expire after 15 days |

## AI features (from M6, only when `FEATURE_AI=true`)

| Data | Purpose | Where | Processor | Retention |
|---|---|---|---|---|
| Rules assistant question (3 to 300 characters) | Answer it from the rules text | Sent to the model and embedding provider; never stored or logged. Logs keep only its length, latency and the cited section ids | Model and embedding provider | Not stored |
| Rules assistant answer cache (key = SHA-256 of the lower-cased question; value = the answer and citations) | Answer a repeated question without another model call | Redis | Hosting Redis provider | 24 hours |
| Rules assistant rate-limit counters (key = client IP; How to Play needs no sign-in) | Cap cost and abuse | Redis | Hosting Redis provider | 60 seconds |
| AI call counters (per minute, per day, per game code) | Budgets in the worker | Redis | Hosting Redis provider | 2 minutes, 2 days and 1 day |
| Post-game coach review (accounts only; arrives with M4 match history, not stored yet) | Show the review again without another model call | Postgres `game_reviews` | Hosting DB provider | With the game history: deleted or anonymised when the account is deleted |
| Game data sent to the model (a bot's own view, a period's price changes, a finished game's summary) | AI bot moves, headlines, coach reviews | Sent with "You" and seat labels ("Player 3") instead of names; no member, account or guest ids, no chat. Bot thoughts and headlines come back and are broadcast to the room, not stored | Model provider | Not stored by us beyond `game_reviews` |

## Operational data

| Data | Purpose | Where | Retention |
|---|---|---|---|
| Security logs (IP, user ID, event type; no passwords, tokens or emails, redacted by pino) | Detect and investigate abuse | Hosting log platform | At least 1 year (DPDP Rules), then deleted |
| Error reports | Fix crashes | Sentry (PII scrubbing on) | Sentry default retention |
| Socket rate-limit counters (key = IP address, or account/guest id; value = a count) | Stop connection and message flooding | Redis `stockex:rl:*` | Expire with their window (10–60 seconds) |

## Processors (vendors touching personal data)

| Vendor | Role | Status |
|---|---|---|
| Hosting provider (web: Vercel; server/worker: Railway, Render or Fly.io) | Runs the apps, holds logs | Chosen at M3/M7 |
| Managed Postgres / Redis provider | Stores data | Chosen at M3/M7 |
| SMTP email provider (whichever `SMTP_HOST` points at; see docs/EMAIL.md) | Sends verification and reset emails | M4 (chosen per deployment) |
| Sentry | Error tracking | Not connected yet (M7): add it to the Privacy Policy in the same PR |
| Cloudflare | Turnstile: sees the IP address and browser details of whoever signs up or asks for a password reset. DNS and TLS from M7 | M4/M7 |
| Model and embedding provider (chosen by env vars) | LLM bot, headlines, rules assistant, coach | M6, only with `FEATURE_AI=true` |

## Not collected, by design

Phone numbers, dates of birth, location, contacts, payment details, advertising IDs, analytics cookies.
