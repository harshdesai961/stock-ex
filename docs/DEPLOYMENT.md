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
| Staging | Parked until the game is more polished (decided 2026-12-17); at the latest before M4 accounts go live | Every merge to `main`, after CI passes, once `STAGING_ENABLED` is `true` (`.github/workflows/deploy-staging.yml`) | Own secrets and database; test accounts only |
| Production | M7 | Release from `main` after staging is checked | Managed Postgres + Redis (`noeviction`) near India; Cloudflare DNS/TLS |

## Staging

**Parked (2026-12-17).** Nothing is deployed yet. Until the repository variable
`STAGING_ENABLED` is `true`, **Deploy staging** is skipped after every merge to `main` instead of
failing on empty secrets. Turn it on in step 7 of the one-time setup.

| Part | Where | Address |
|---|---|---|
| Web app (`apps/web`) | Vercel project `stock-ex-staging` | `https://<project>.vercel.app` (W2) |
| Game server (`apps/server`) | Railway service `server` in project `stock-ex-staging`, Singapore region (W1) | Railway's generated `https://<service>.up.railway.app` |
| Postgres | Railway Postgres in the same project | Public TCP proxy, for Vercel and the migrations |
| Redis | Railway Redis in the same project, password on, `maxmemory-policy noeviction` | Private network, for the game server only |

Staging never holds real user data: test accounts only (spec 11).

### pgvector and the AI worker (M6)

- **Postgres must have the `vector` extension available**, even with AI off: migration `0001_rule_chunks` runs `CREATE EXTENSION IF NOT EXISTS vector` as the migration role (ADR-0011). Check before the first deploy after M6 by running `SELECT * FROM pg_available_extensions WHERE name = 'vector';` against the staging database. If it returns no row, replace the Postgres service with a pgvector-enabled one (Railway offers a pgvector Postgres template); staging holds only test data, so starting from an empty database is fine.
- **AI stays off on staging** until the developers choose a provider and create a key with a spending cap. To turn it on: add a third Railway service, `ai-worker`, built from the same repository with `pnpm --filter @stock-ex/ai-worker start` (no public port); give it `DATABASE_URL` (app role), `REDIS_URL`, `FEATURE_AI=true` and the `AI_` variables (docs/DEVELOPMENT.md); set `FEATURE_AI=true` on the server too; then run `pnpm ai:ingest` once against staging. The model key is set only on the worker service.

### One-time setup (a developer, about 45 minutes)

Accounts, tokens and secrets stay with the developers. Nothing below goes into the repository,
a chat, or a pull request.

1. **Railway project.** Create a project `stock-ex-staging` in the Singapore region. Add a
   Postgres and a Redis service.
   - **Redis:** set its start command to
     `redis-server --requirepass $REDIS_PASSWORD --maxmemory-policy noeviction`, so BullMQ jobs
     are never evicted (ADR-0012).
   - **Postgres:** turn on the public TCP proxy, and note its connection string; it is the
     migration (owner) role.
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
   | `SERVER_HOST` / `SERVER_PORT` | `0.0.0.0` / `4000` |
   | `TRUST_PROXY` | `true` (Railway's proxy sets the client address) |
   | `DATABASE_URL` | The app role's URL (`APP_DB_USER`), private network |
   | `REDIS_URL` | `redis://default:<password>@<redis private host>:6379` |
   | `WEB_URL` | The Vercel staging address: the only Origin the socket accepts |
   | `SOCKET_TOKEN_SECRET` | A fresh random secret, the same one the web app uses |
   | `GAME_CLOCK` | `normal` (the server refuses `fast` in production) |
   | `LOG_LEVEL` | `info` |

4. **Vercel project.** Import the repository, set the root directory to `apps/web`, and turn
   off automatic Git deployments (the workflow deploys after CI). Set the web variables for the
   Production environment from `.env.example`. The ones that differ from local:
   - `WEB_URL`: the Vercel address.
   - `SERVER_URL`, `NEXT_PUBLIC_SERVER_URL`: the Railway server address. The public one is
     built into the browser code, so change it only with a redeploy.
   - `DATABASE_URL`: the app role's URL over the public proxy.
   - `BETTER_AUTH_SECRET`: fresh. `SOCKET_TOKEN_SECRET`: the server's.
   - Turnstile: a real site key and secret for the Vercel hostname.
   - SMTP: a test inbox such as Mailtrap, never a real mailbox.
5. **GitHub environment `staging`** (repository settings → Environments). Optionally limit it to
   the `main` branch.
   - Secrets:
     - `RAILWAY_TOKEN`: a Railway project token for the staging environment.
     - `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`: from `vercel link`'s
       `.vercel/project.json`; don't commit that folder.
     - `STAGING_DATABASE_URL`, `STAGING_DATABASE_MIGRATION_URL`, `STAGING_APP_DB_USER`,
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
