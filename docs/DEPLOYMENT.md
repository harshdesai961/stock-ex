# Deployment

Staging arrived in M3 (docs/WEB_APP_PLAN.md section 5, decisions W1, W2 and W10); production
follows in M7.

## Local production-like run

```bash
docker compose --profile full up --build
```

Builds `docker/app.Dockerfile` for web, server and worker, and connects them to the Compose Postgres and Redis by service name. Ports stay bound to 127.0.0.1.

## Plan

| Environment | When | Deployed from | Notes |
|---|---|---|---|
| Staging | Being set up (2026-12-17) on Vercel Hobby and Railway's free plan; Railway Hobby ($5/month) once the game is more polished | Every merge to `main`, after CI passes, once `STAGING_ENABLED` is `true` (`.github/workflows/deploy-staging.yml`) | Own secrets and database; test accounts only |
| Production | M7 | Release from `main` after staging is checked | Managed Postgres + Redis (`noeviction`) near India; Cloudflare DNS/TLS |

## Staging

**Plans (decided 2026-12-17):** Vercel's free Hobby plan for the web app (fine for a
non-commercial test site) and Railway's **free plan** for the rest, moving to Railway Hobby
($5/month) once the game is more polished or the free limits get in the way. Until the
repository variable `STAGING_ENABLED` is `true`, **Deploy staging** is skipped after every merge
to `main` instead of failing on empty secrets; step 7 of the one-time setup turns it on.

**What Railway's free plan allows, and how staging fits** (check
[railway.com/pricing](https://railway.com/pricing) when you sign up; Railway's own pages
disagree on the monthly credit):

| Free plan limit | Staging uses |
|---|---|
| 1 project, up to 3 services | `postgres`, `redis`, `server`: exactly three. The web app is on Vercel; the AI worker stays off. |
| 1 vCPU and 0.5 GB RAM per service | Enough for a small Postgres, Redis and the Node server. Redis is capped at 300 MB so it refuses writes instead of being killed. |
| 1 volume of 0.5 GB per project | Postgres gets it. **Redis runs without a volume:** a Redis restart loses pending timers and bot moves, so games in progress at that moment stall. Acceptable for test games only. |
| A small monthly usage credit; services stop when it runs out | Staging just goes offline until the next month. Nothing in Postgres is lost. That is the signal to upgrade. |
| Idle services sleep and wake on a request | The first visit after a quiet spell is slow; the deploy's health check retries for 2 minutes. Watch the usage page in the first week: the game server keeps polling Redis, which may keep it awake and spend the credit. |

| Part | Where | Address |
|---|---|---|
| Web app (`apps/web`) | Vercel project `stock-ex-staging` | `https://<project>.vercel.app` (W2) |
| Game server (`apps/server`) | Railway service `server` in project `stock-ex-staging`, Singapore region if the plan offers it (W1) | Railway's generated `https://<service>.up.railway.app` |
| Postgres | Railway service `postgres` from the image `pgvector/pgvector:0.8.7-pg18-trixie`, the same as local, on the project's one volume | Public TCP proxy, for Vercel and the migrations; private network for the server |
| Redis | Railway service `redis` from the image `redis:8-alpine`, password on, `maxmemory-policy noeviction`, no volume on the free plan | Private network, for the game server only |

Staging never holds real user data: test accounts only (spec 11).

### pgvector and the AI worker (M6)

- **Postgres must have the `vector` extension available**, even with AI off: migration `0001_rule_chunks` runs `CREATE EXTENSION IF NOT EXISTS vector` as the migration role (ADR-0011). The `pgvector/pgvector` image in step 1 has it; Railway's default Postgres may not, which is why staging doesn't use it.
- **AI stays off on staging** until the developers choose a provider and create a key with a spending cap. The worker would be a fourth service, so it needs Railway Hobby. To turn it on: add a service `ai-worker`, built from the same repository with `pnpm --filter @stock-ex/ai-worker start` (no public port); give it `DATABASE_URL` (app role), `REDIS_URL`, `FEATURE_AI=true` and the `AI_` variables (docs/DEVELOPMENT.md); set `FEATURE_AI=true` on the server too; then run `pnpm ai:ingest` once against staging. The model key is set only on the worker service.

### One-time setup (a developer, about an hour)

Accounts, tokens and secrets stay with the developers. Nothing below goes into the repository,
a chat, or a pull request.

1. **Railway project.** Sign up on the free plan (a new account starts with a 30-day trial) and
   create an empty project `stock-ex-staging`, in the Singapore region if it's offered.
   Railway may ask about variables and settings as soon as a service exists: add the variables
   first, then apply the staged changes (or redeploy), or the container starts without them.
   Generate the passwords below with
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` (43
   characters, the minimum for `SOCKET_TOKEN_SECRET` and `BETTER_AUTH_SECRET`); keep them in
   your password manager, never in a file in the repository.
   - **Postgres:** New → Docker Image → `pgvector/pgvector:0.8.7-pg18-trixie`. Name the service
     `postgres`. Variables: `POSTGRES_USER` (e.g. `stockex_owner`), `POSTGRES_PASSWORD` (fresh),
     `POSTGRES_DB` = `stockex`. Attach the project's volume at `/var/lib/postgresql` (Postgres
     18 images keep their data there). In Networking, add a **TCP proxy** on port `5432` and
     note its host and port. The migration (owner) URL is then
     `postgresql://<POSTGRES_USER>:<POSTGRES_PASSWORD>@<proxy host>:<proxy port>/stockex`.
   - **Redis:** New → Docker Image → `redis:8-alpine`. Name the service `redis`, add a variable
     `REDIS_PASSWORD` (fresh), no volume, and set its custom start command to
     `sh -c 'exec redis-server --requirepass "$REDIS_PASSWORD" --maxmemory 300mb --maxmemory-policy noeviction'`.
     `noeviction` keeps BullMQ jobs from being dropped (ADR-0012); no public networking.
   - **No health check path on `postgres` or `redis`.** Railway's health check is an HTTP
     request, which neither speaks, so the check never passes: the deployment never goes live
     and the TCP proxy has nothing behind it (the migration step then fails with
     `read ECONNRESET`). Only the `server` service gets a health check.
   - Pick an app role name and password for step 3 too: `APP_DB_USER` (e.g. `stockex_app`) and
     `APP_DB_PASSWORD` (fresh, at least 16 characters). The first deploy creates that role.
2. **Game server service.** Add an empty service `server` (deploys come from the workflow, not
   from a GitHub link). In its settings:
   - Build with the Dockerfile at `docker/app.Dockerfile` with build argument `APP=server`.
     Railway reads the path from the service variable `RAILWAY_DOCKERFILE_PATH`, and gives
     variables the Dockerfile declares with `ARG` to the build; check both in Railway's
     Dockerfile settings when you set it up.
   - Networking: generate a public domain on port `4000`.
   - Health check path: `/health`.
3. **Server variables** (Railway, service `server`). Names come from `.env.example`:

   | Variable | Value |
   |---|---|
   | `RAILWAY_DOCKERFILE_PATH` | `docker/app.Dockerfile` |
   | `APP` | `server` |
   | `NODE_ENV` | `production` |
   | `SERVER_HOST` / `SERVER_PORT` | `::` / `4000`. `::` listens on IPv6 and IPv4; Railway's health check and private network use IPv6, so `0.0.0.0` gets "connection refused" |
   | `PORT` | `4000`. Railway sends its health check to `$PORT`, not to `SERVER_PORT` |
   | `TRUST_PROXY` | `true` (Railway's proxy sets the client address) |
   | `DATABASE_URL` | The app role's URL over the private network: `postgresql://<APP_DB_USER>:<APP_DB_PASSWORD>@postgres.railway.internal:5432/stockex` |
   | `REDIS_URL` | `redis://default:${{redis.REDIS_PASSWORD}}@redis.railway.internal:6379?family=0`. `?family=0` lets ioredis look the name up over IPv6 (it defaults to IPv4 only) |
   | `WEB_URL` | The Vercel staging address: the only Origin the socket accepts |
   | `SOCKET_TOKEN_SECRET` | A fresh random secret, the same one the web app uses |
   | `GAME_CLOCK` | `normal` (the server refuses `fast` in production) |
   | `LOG_LEVEL` | `info` |

4. **Vercel project**, on the **repository owner's** Vercel account. On Hobby, Vercel deploys a
   commit only if its author owns the account, CLI deploys included, and the commit CI deploys is
   the owner's merge commit. (Keep merging with "Create a merge commit": a squash merge makes the
   pull request's author the commit author.) Import the repository, set the root directory to
   `apps/web`, and stop Git from deploying on its own: Project Settings → Git → **Ignored Build
   Step** → "Don't build anything". The workflow deploys after CI instead. Set the web variables for the
   Production environment from `.env.example`. The ones that differ from local:
   - `WEB_URL`: the Vercel address, e.g. `https://stock-ex-staging.vercel.app`.
   - `SERVER_URL`, `NEXT_PUBLIC_SERVER_URL`: the Railway server address, e.g.
     `https://server-production-xxxx.up.railway.app`. The public one is built into the browser
     code, so change it only with a redeploy.
   - Write every address in full, with `https://`, without a trailing slash, quotes or spaces.
     Railway's dashboard shows its domain without `https://`; copied that way, the build stops
     with "Invalid URL".
   - `GRIEVANCE_EMAIL`: required in production; it is shown publicly on `/grievance` and in the
     Privacy Policy (spec §12.3). Use a mailbox made for the project, not a personal address.
   - `DATABASE_URL`: the app role's URL over the TCP proxy:
     `postgresql://<APP_DB_USER>:<APP_DB_PASSWORD>@<proxy host>:<proxy port>/stockex`.
   - `BETTER_AUTH_SECRET`: fresh. `SOCKET_TOKEN_SECRET`: the server's.
   - Turnstile: Cloudflare's test keys from `.env.example` are enough to start (the check then
     passes every request). Before anyone tests sign-up on staging, switch to a real site key and
     secret for the Vercel hostname (free in the Cloudflare dashboard).
   - SMTP: leave empty to start; guests can play, but sign-up and reset emails fail. When testing
     accounts, use a test inbox such as Mailtrap, never a real mailbox (docs/EMAIL.md).
5. **GitHub environment `staging`** (repository settings → Environments). On a repository owned
   by a personal account, only the owner can create environments, secrets and variables, so the
   owner does steps 5 and 7. Optionally limit it to
   the `main` branch.
   - Secrets:
     - `RAILWAY_TOKEN`: a Railway project token for the staging environment.
     - `VERCEL_TOKEN`: Vercel → Account Settings → Tokens.
     - `VERCEL_ORG_ID`: your Vercel account's ID (Account Settings → General) or the team's ID.
     - `VERCEL_PROJECT_ID`: Project Settings → General. (`vercel link` also writes both IDs to
       `.vercel/project.json`; that folder is git-ignored.)
     - `STAGING_DATABASE_URL` (the app role over the TCP proxy, as for Vercel),
       `STAGING_DATABASE_MIGRATION_URL` (the owner URL from step 1), `STAGING_APP_DB_USER`,
       `STAGING_APP_DB_PASSWORD`.
   - Variables:
     - `RAILWAY_SERVICE`: `server`.
     - `STAGING_SERVER_URL`, `STAGING_WEB_URL`: the two public addresses.
6. **First deploy.** Run **Actions → Deploy staging → Run workflow**. It creates the app role,
   runs the migrations, deploys the server, then the web app, and checks `/health` on both.
7. **Turn on automatic deploys.** Repository settings → Secrets and variables → Actions →
   **Variables** → New repository variable: `STAGING_ENABLED` = `true`. It must be a repository
   variable, not one in the `staging` environment: the workflow reads it before the job starts,
   when environment variables aren't loaded yet. Set it back to `false` to pause staging.
8. **Done-when check (M3).** Both developers open the staging address, create a private room,
   play a game to Game Over, and tick the item in `docs/STATUS.md`.

### Moving to Railway Hobby later

Upgrade the account in Railway's billing settings; the project, services, addresses and tokens
stay the same, so nothing in the repository or GitHub changes. Then:

1. Give Redis a volume at `/data` and add `--appendonly yes` to its start command, so timers
   and bot moves survive a Redis restart.
2. Set a usage limit in Railway's billing settings so a mistake can't run up a bill.
3. Add the AI worker if AI is turned on (above).

### Every merge to `main`

CI runs. When it passes for a push to `main` in this repository and `STAGING_ENABLED` is `true`,
**Deploy staging** does the
following, one run at a time:

1. Checks out exactly the commit CI tested.
2. Runs `db:roles` and `db:migrate` with the migration role.
3. Deploys the server with `railway up --ci`, then the web app with Vercel's
   `pull`, `build` and `deploy --prebuilt`.
4. Waits for both health checks.

A pull request, including one from a fork, never reaches the staging secrets.

### Rolling back

- **Web:** in Vercel, open Deployments, pick the last good one and **Promote to Production**.
  Or, with the CLI, run `vercel rollback`.
- **Server:** in Railway, open the service's Deployments, pick the last good one and
  **Redeploy**. Live games carry on: snapshots and timers are in Redis, and a restarted server
  re-adds them (docs/GAME_SERVER_PLAN.md 5.7).
- **Database:** migrations only move forward and are never edited after merge (spec 11). To undo
  a schema change, merge a new migration that reverses it. Backups and a tested restore are M7.

### Secrets

Rotate a leaked or departed developer's secret at once in Railway, Vercel and the GitHub
environment, then redeploy. A new `SOCKET_TOKEN_SECRET` must go to both the server and the web
app together; until both have it, new connections are refused.

Rollback, backup-restore test and load-test results for production go here at M7.
