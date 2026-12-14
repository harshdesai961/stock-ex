# What we learned

Plain-language notes on the concepts behind each milestone, with pointers to the code. Written for us coming from PHP / CodeIgniter 4, and for interview prep.

---

## Milestone 0: secure scaffold

### Monorepo with pnpm workspaces + Turborepo
One Git repo holds every app and library. **pnpm workspaces** link them (`"@stock-ex/shared": "workspace:*"` means "use the copy in this repo"). **Turborepo** runs a script (`build`, `lint`, `test`) in every package in dependency order and caches results, so a second `pnpm lint` with no changes is instant. CodeIgniter comparison: imagine `app/`, `system/` and your own libraries as separate Composer packages that are always version-locked together.
→ `pnpm-workspace.yaml`, `turbo.json`

### Building internal packages
`packages/shared`, `db` and `engine` compile TypeScript to `dist/` with `tsc`, and their `package.json` `exports` point at `dist`. Apps import the compiled JS like any npm package. That's why `turbo.json` says `"dependsOn": ["^build"]`: the caret means "build my dependencies first".
→ `packages/shared/package.json`, `docs/DECISIONS.md` ADR-0004

### Environment validation with Zod ("fail fast")
TypeScript types vanish at runtime, so `process.env.SECRET` could be missing or `"CHANGE-ME"` while the code compiles fine. Each app parses its slice of `.env` through a **Zod schema** at start-up and refuses to boot with a list of *names* that are wrong (never the values). It's like CodeIgniter's `.env` plus a validation rule set that runs before the framework starts.
→ `packages/shared/src/env/schema.ts`, `load.ts`, tests in `env.test.ts`

### Least privilege in the database
Two Postgres roles: the **migration role** owns the tables and can change them, the **app role** can only read and write rows. If someone found an injection bug in the app, they still couldn't `DROP TABLE`. `pnpm healthcheck` actually asks Postgres `has_schema_privilege(current_user, 'public', 'CREATE')` to prove it.
→ `packages/db/scripts/ensure-roles.ts`, `scripts/ping.ts`

### Why `format('%I', '%L')` in SQL
Normal values are passed as query parameters (`$1`), which makes injection impossible, and Drizzle always does this. But `CREATE ROLE name PASSWORD 'x'` can't take parameters. Instead of gluing strings together, we ask Postgres to quote them: `%I` quotes an identifier, `%L` a literal.

### Content Security Policy with a nonce
A **CSP** header tells the browser which scripts may run. A **nonce** is a random value generated per request: Next.js stamps it on its own `<script>` tags, and the header says "only scripts with this nonce". An attacker who injects `<script>` can't guess it, so XSS payloads don't execute. The cost: every page is rendered per request (no static HTML caching).
→ `apps/web/proxy.ts`, `apps/web/app/layout.tsx`, `apps/web/src/csp.test.ts`

### Hardened HTTP server
`helmet` adds security headers; CORS only allows the web app's own origin; a **global exception filter** turns any error into `{ code, message }` so stack traces never reach a browser; `trust proxy` is off unless we're behind a known proxy, so attackers can't fake their IP with `X-Forwarded-For`.
→ `apps/server/src/bootstrap.ts`, `common/all-exceptions.filter.ts`

### Structured logging with redaction
pino writes JSON lines that log platforms can search. A **redact** list replaces passwords, tokens, cookies and emails with `[redacted]` *before* the line is written, and a unit test proves it.
→ `apps/server/src/logger/logger.ts`, `logger.test.ts`

### Supply-chain safety
The lockfile pins every transitive dependency; CI installs with `--frozen-lockfile`. pnpm blocks packages' install scripts unless approved (`allowBuilds` in `pnpm-workspace.yaml`; only `esbuild` is allowed). GitHub Actions are pinned to commit SHAs, because a tag like `v7` can be moved by whoever controls the repo.
→ `pnpm-workspace.yaml`, `.github/workflows/ci.yml`

### Secret scanning
**gitleaks** runs in the pre-commit hook on staged changes and in CI on new commits. The hook fails *closed*: if gitleaks isn't installed, the commit is blocked rather than silently skipped.
→ `.husky/pre-commit`, `.gitleaks.toml`

### NestJS dependency injection without magic
Nest normally reads constructor parameter types from metadata the TypeScript compiler emits (`emitDecoratorMetadata`). We write `@Inject(HealthService)` explicitly, so DI also works in test runners that don't emit that metadata, and the code says exactly what it receives.
→ `apps/server/src/health/health.controller.ts`, `apps/server/vitest.config.ts`

## Milestone 4 (first slice): accounts and email

### Who checks the rules: the form or the server?
Both, but only the server's check counts. The login card validates with the shared Zod schemas for instant feedback, and a Better Auth `before` hook runs `signUpRequestSchema` on the server. Anyone can skip the form and call `/api/auth/sign-up/email` directly; the hook still refuses a missing 18+ tick or a name like `<img>`.
→ `packages/shared/src/auth.ts`, `apps/web/src/lib/auth.ts` (`hooks.before`)

### Email verification before any session
With `requireEmailVerification`, sign-up creates the user but no session. The emailed link carries a signed token; opening it marks the email verified and signs you in. Until then, logging in answers 403 and sends a fresh link.
→ `apps/web/src/lib/auth.ts` (`emailVerification`), `apps/web/src/components/auth-card.tsx` (`inbox` mode)

### Not telling attackers which emails exist
"Forgot password" and "create account" reply the same whether or not the address has an account. The real owner gets an email ("someone tried to sign up with your address") and the stranger learns nothing.
→ `onExistingUserSignUp` in `apps/web/src/lib/auth.ts`

### Sending email after the response
Better Auth hands each email's promise to `advanced.backgroundTasks`, and we pass it to Next's `after()`. The visitor gets an answer straight away, slow SMTP can't stall the request, and response times don't give away whether an account exists.

### SMTP, not a vendor SDK
nodemailer speaks plain SMTP, so moving from Gmail to Brevo to Resend is a change in `.env`, not in code. Without `SMTP_HOST`, development prints each email in the terminal and saves it to `.dev-mail/`; production refuses to send.
→ `apps/web/src/lib/email/`, `docs/EMAIL.md`

### Two copies of one library
Better Auth brings `kysely`, an optional peer of drizzle-orm, so pnpm made a second copy of drizzle-orm for the web app, and Drizzle types from the two copies don't mix. The fix: apps never import drizzle-orm. All queries live in `@stock-ex/db` (`createProfile`, `getProfile`, `confirmAge`).
→ `packages/db/src/profiles.ts`

### Turnstile and the CSP
Turnstile's script is added by a trusted script, which `'strict-dynamic'` allows, so the only CSP change is `frame-src https://challenges.cloudflare.com` for its iframe. Turnstile also checks the device clock: a PC whose clock is hours off sees "Incorrect device time".
→ `apps/web/proxy.ts`

## Milestone 1: the game engine, bots and simulator

### A pure, deterministic engine
The engine never reads a clock, the network or `Math.random`; ESLint blocks them. Given the same seed, settings, players and moves, it always gives the same result, so tests can replay whole games and the server can rebuild a room after a restart.
→ `packages/engine/eslint.config.js`, `packages/config/eslint` (`engine()`)

### Seeded randomness
The server makes a 128-bit seed with `node:crypto`. The engine turns it into an sfc32 generator (about 30 lines, no dependency) and shuffles with Fisher–Yates, using rejection sampling so every order is equally likely. The seed is revealed at Game Over, so players can check the deals.
→ `packages/engine/src/core/rng.ts`

### All or nothing, with a version number
`applyAction` returns a new state and its events, or an error and leaves the old state untouched. Each action names the state version it was made against, so a double click or a timer that fires after the player moved is refused instead of applied twice.
→ `packages/engine/src/core/apply.ts`

### Integer money
Rupees and shares are integers. Currency percentages use integer arithmetic (`floor((cash × % + 2,50,000) / 5,00,000) × 5,000` for "round to ₹5,000, halves up"), so no floating-point error can creep in.
→ `currencyAmount` in `packages/engine/src/rules/resolution.ts`

### The projection is the anti-cheat boundary
`projectForPlayer` is the only way state leaves the engine. It copies fields in one by one (an allowlist), so a secret added to the state later stays hidden by default. A property test plays random games and searches every view, for every player, for hidden card ids, the generator state and an early seed. Breaking the projection on purpose makes it fail on the first game.
→ `packages/engine/src/view/project.ts`, `project.test.ts`

### Property-based tests
fast-check runs the same check over hundreds of random seeds and games. When one fails, it shrinks the input to the smallest failing case. Shares are always conserved, nothing goes negative, replays match the live game, and refused moves change nothing.
→ `packages/engine/src/**/*.test.ts`, `src/testing/random-play.ts`

### Bots that see only what a player sees
Every bot is a function of its own `PlayerView` and its own seeded generator. Medium buys what its cards favour. Hard also counts cards (each company's cards sum to zero), aims for Chairman and Director, weighs the currency cards and uses Share Suspended against the leader. Over 1,000 simulated games Hard finished ahead of Easy in 74.5% of pairings (the target was over 60%). The M6 LLM bot will implement the same contract.
→ `packages/engine/src/bots/`, `pnpm sim -- --games 1000`


## Milestone 2: the game server

### One room, one queue, one compare-and-set
Every change to a room or its game runs in an in-process queue keyed by the room code, so two
messages for the same table never interleave on one server. Across servers, each save is a Redis
compare-and-set: if another server changed the room first, the change is retried on the new
state. Concurrency tests fire 20 moves at once from two servers; exactly one lands.
→ `apps/server/src/store/keyed-queue.ts`, `keyed-store.ts`, `test/game-concurrency.int.test.ts`

### Version numbers and action ids
Each move names the game version it was made against and carries a random `actionId`. A stale
version is refused, and a resent `actionId` gets its first reply without being applied again, so
double clicks, retries after a dropped connection and racing tabs are all harmless.
→ `apps/server/src/game/game-rules.ts` (`applyMove`)

### Each viewer has its own channel
Every seat and the spectators get their own Socket.IO channel. The server sends each channel its
own projection, so a hand can only ever reach its owner, and a broadcast never waits on other
servers. A test plays a whole game and searches every message for other hands, the seed and ids.
→ `apps/server/src/game/game-views.ts`, `test/game-leak.int.test.ts`

### Timers that survive a restart
Turn timers, bot moves, the start countdown and the away check are BullMQ delayed jobs stored in
Redis, with ids built from the room and version, so adding one twice keeps one and a late one
finds the game has moved on. If a server stops, another server's worker fires its timers.
→ `apps/server/src/game/game-queue.ts`, `test/game-timers.int.test.ts`

### Bots stand in, people take over again
A player who drops keeps the seat for 60 seconds; then, or straight away if they leave, or after
3 timeouts in a row, a Medium bot plays it. The away check is a job that only acts if the player
is still away since the same moment, so coming back in time needs no clean-up.
→ `apps/server/src/game/game.gateway.ts` (`afk`, `takeBackControl`), `test/game-presence.int.test.ts`

### Shutting down without dropping a move
On shutdown the server refuses new messages with `unavailable`, lets running jobs and handlers
finish, then closes its sockets and Redis connections. Because every change is saved before
anyone is told, another server can carry on from the snapshot.
→ `apps/server/src/realtime/in-flight.ts`, `redis-io.adapter.ts`


## Milestone 3: the web app

### The browser only displays and asks
The table never works out a result. Buy and Sell are enabled from the server's legal actions for
this turn, and the trade dialog offers at most the server's limit. Every number on screen comes
from the last `game:state`. One pure function, `toTableView`, turns that message into what the
table draws, so the components are the same ones the design preview uses.
→ `apps/web/src/lib/game-mapper.ts`, `src/components/live-table.tsx`

### One store per room page, cleared between games
A small Zustand store keeps the newest `game:state` and writes each `game:events` batch to the
Market Tape once.
- It ignores a state older than the one it holds, but keeps one with the same version: taking
  back control changes the seat without a new game version.
- It lives as long as the room page and is cleared when the room goes back to the lobby or into
  a rematch countdown, so two games never mix.
- The server sends `room:state` before the new game's first `game:state`, so nothing is lost in
  between.

→ `apps/web/src/lib/game-store.ts`, `src/components/room-lobby.tsx`

### A move is made once and sent until answered
Each click becomes one move with a random `actionId`. If the connection drops before the reply,
the same move, with the same id, goes again after the page rejoins the room. The server
recognises the id and answers without applying it twice. Only one move is in flight at a time.
→ `apps/web/src/lib/move-sender.ts`

### Counting down on the server's clock
Deadlines are server times. The page pings the server a few times, assumes each reply was made
halfway through its round trip, and keeps the ping with the shortest trip. A computer whose
clock is a minute off still shows the right seconds.
→ `apps/web/src/lib/server-clock.ts`

### Why the table lives on `<body>`
The room page fades in with a CSS transform. Inside a transformed element, `position: fixed`
is measured from that element instead of the window. The full-window table and the countdown
are therefore drawn through a React portal on `<body>`.
→ `apps/web/src/components/room-lobby.tsx` (`createPortal`)

### A fast clock for tests, refused in production
`GAME_CLOCK=fast` turns turns into seconds, so Playwright can play a whole game in two browsers
in about a minute. The server refuses to start with it when `NODE_ENV=production`.
→ `apps/server/src/game/timing.ts`, `apps/web/e2e/multiplayer.spec.ts`

### Staging gets only what CI passed
The deploy workflow starts when CI finishes, not when code is pushed. It runs only for a green
run on a push to `main` in this repository, so a pull request never sees the staging secrets.
It migrates first, then deploys the server, then the web app, then checks both health
endpoints.
→ `.github/workflows/deploy-staging.yml`, `docs/DEPLOYMENT.md`
