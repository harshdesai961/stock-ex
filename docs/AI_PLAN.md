# Milestone 6 plan: AI

**Status: proposed 2026-12-16, built in the same pull request.** A1 to A3 were confirmed by a
developer on 2026-12-16. A4 to A12 are proposals to confirm in review. The spec is
`docs/PROJECT_SPEC.md` sections 9.2 to 9.5 and 16 (M6). ADR-0011 already chose Postgres with
pgvector for retrieval.

## 1. What M6 delivers

| Feature | With AI on | With AI off, no key, over budget or timed out |
|---|---|---|
| AI bot (new level "AI") | LangGraph: observe → analyze → decide → validate → retry once → fallback | Plays as the Hard bot |
| Market commentator | One fictional headline per big mover after each reveal | Template headlines |
| Rules assistant | Hybrid retrieval over our rules + a cited, Zod-checked answer | Full-text search results, no model call |
| Post-game coach | Summary → moments → retrieve → write → verify | Template review |
| Evaluations | `pnpm ai:eval`, `pnpm ai:sim` | Same commands with the fake model |

**Done when** (spec 16):
- AI bots finish full games with 0 illegal moves reaching the engine;
- the rules golden set reaches recall@5 ≥ 90%, and every answer cites a retrieved section;
- every stored coach review passes `verify`;
- everything still works through its fallback with AI off.

## 2. Confirmed with the developers (2026-12-16)

| # | Decision |
|---|---|
| A1 | **M6 is built before M4.** The coach's pure parts are built and tested now: summary, moments, the graph and `verify`. Storing reviews in `game_reviews` and the "Review my game" button wait for M4's `game_events` table and match history. M4's plan is being written separately and owns those tables. |
| A2 | **Tests use a fake model.** CI and the tests use a deterministic fake chat model and a deterministic local embedder; nothing calls a paid API. The developers run `pnpm ai:ingest`, `pnpm ai:eval` and `pnpm ai:sim` with their own key and record the numbers in `docs/LEARNING.md`. |
| A3 | **One pull request** holds this plan and the code, as M3's PRs 3 to 8 did. |

The model provider is still the developers' choice: the question was left open. The code does
not depend on one (A4).

## 3. Proposed decisions

| # | Decision | Why |
|---|---|---|
| A4 | **Any OpenAI-compatible provider, through our own small client.** `AI_BASE_URL`, `AI_API_KEY`, `AI_CHAT_MODEL` and `AI_EMBEDDING_MODEL` choose it. Optional `AI_EMBEDDING_BASE_URL` / `AI_EMBEDDING_API_KEY` let embeddings come from a different provider. The client is about 150 lines of `fetch` with Zod on every response. LangGraph.js (spec 2) runs the graphs; no LangChain provider packages are added. | Many providers and local servers offer the OpenAI-compatible chat-completions and embeddings API, so switching is a config change. One small client is easier to audit than a provider SDK per vendor, and every reply is Zod-checked anyway. Check the chosen provider's docs for its compatible endpoint. |
| A5 | **Embeddings are 1,024 numbers, with an HNSW cosine index.** The client asks for `dimensions: 1024` and refuses any other length. `rule_chunks.embedding` is `vector(1024)`. | pgvector's HNSW index needs a fixed size, and 1,024 is a size most embedding models can produce. |
| A6 | **Postgres image `pgvector/pgvector:0.8.7-pg18-trixie`** in Compose and CI. The migration runs `CREATE EXTENSION IF NOT EXISTS vector`. The image uses a new volume, `pgvector-data`, so each developer's local database starts empty once: run `pnpm bootstrap`. The old `pgdata` volume is left alone, not deleted. | The official Alpine image has no pgvector. The Debian-based image sorts text differently from Alpine (glibc vs musl), so reusing the old data folder risks broken text indexes. Railway offers Postgres with pgvector for staging. |
| A7 | **Corpus: `docs/rules/rules.md` and How to Play.** Rules chunks are one per numbered heading (`rules:6.2`) and one per ruling (`rules:R11`). How to Play is read from its `<Section id>` blocks with the TypeScript compiler, not by scraping the page (`htp:turn`). `pnpm ai:ingest` re-embeds only chunks whose content or embedding model changed. | The spec's corpus, split where the text already has ids that citations can show. |
| A8 | **A second BullMQ queue, `ai`, from game server to worker.** Job kinds: `bot`, `headlines`, `rules`; `review` is added with M4, when reviews have a place to be stored (A1). Payloads and return values are Zod-checked on both sides. The server waits with a deadline (bot 8 s, headlines 5 s, rules 10 s), and any wait happens outside the room's queue, so a slow model never holds up a table. | Only the worker holds API keys (spec 2). The server stays the authority: it applies the bot's proposal through the engine like any move. |
| A9 | **AI bot level `llm`**, shown as "AI". It is a room bot level only; the engine's `BOT_LEVELS` are unchanged. With `FEATURE_AI=false` the server refuses to add one, and an existing one plays as Hard. Before a view leaves the server, every player name becomes "Player N", the viewer's own seat becomes "You", member ids become seat labels, and the result is checked against `botViewSchema`; a view that fails plays as Hard. The worker checks a proposal against the view's legal actions; the engine checks it again on the server. | Keeps the engine pure. Spec 9.2: no names, ids or chat reach the provider, and the bot can only propose a legal action. |
| A10 | **Bot thoughts and headlines are short, filtered plain text.** A thought is at most 140 characters, a headline at most 100. Both go through the chat filter and are rendered as React text. They are sent as `game:botThought` and `game:headlines` and shown in the Market Tape. | LLM output shown to people is untrusted output (OWASP LLM05). |
| A11 | **The rules assistant is `POST /api/rules/ask` on the game server.** The question is 3 to 300 characters. Limits are 5 questions a minute per client IP and a global daily budget, both counted in Redis. Answers are cached for 24 hours under a hash of the normalised question; the question text itself is never stored. When AI is unavailable, the server runs the full-text fallback itself, as the app role, read-only on `rule_chunks`. The web app adds an "Ask the rules" box to How to Play and a help button at the table. | Spec 9.3. How to Play visitors may not be in a room, so the limit is per IP rather than per signed-in person. |
| A12 | **Guards live in the worker.** Each model call has a timeout and a max-token limit. Budgets are counted in Redis: AI-bot calls per game (300), model calls per minute (60) and per day (`AI_DAILY_CALL_BUDGET`, default 2,000). Over a budget, or with no key, the worker skips the model and uses the fallback. LangSmith tracing stays off: we never set `LANGSMITH_TRACING`. | Spec 9.2 and OWASP LLM10 (unbounded consumption). `@langchain/core` includes the LangSmith client, which only sends data when tracing is turned on. |

## 4. How each part works

**AI bot.** The server's bot job sees a seat at level `llm`. Before taking the room's queue,
it:
1. projects the seat's view and swaps names for labels;
2. adds an `ai` job and waits up to 8 s for `{ action, thought, source }`;
3. applies the action in the room's queue, if the game version hasn't changed.

The Hard bot moves instead when:
- the job fails or times out;
- the proposal is refused;
- AI is off.

In the worker, the graph runs `observe → analyze → decide → validate`:
- **observe:** a compact summary of the view;
- **analyze:** the engine's expected movements and a `simulateAction` of each candidate, all pure functions;
- **decide:** structured output, Zod-checked;
- **validate:** checks the action against `view.legal`.

A refused proposal gets one retry with the reason, then falls back to Hard.

**Commentator.** When a move's events include the reveal (`PRICES_SETTLED`), the server picks
the big movers: a move of 20% or more, at most three. If none moved that much, the single
biggest move counts. It broadcasts template headlines at once. With AI on, it asks the worker
(5 s) and broadcasts the model's headlines when they arrive.

**Rules assistant.** Hybrid retrieval in Postgres: the top 20 by cosine distance (HNSW) and the
top 20 by full-text rank are merged with reciprocal rank fusion (k = 60), and the best 5 go to
the model. The answer is `{ answer, citations[], covered }`. Every citation must be one of the
5 retrieved ids, or the answer is retried once and then replaced by the fallback.

**Coach.** `summarise` replays the game: per-period prices, trades, holdings and net worth.
`findMoments` picks:
- the biggest net-worth swings;
- a Chairman or Director threshold missed by one lot;
- shares sold just before a rise.

`retrieve` fetches the rule behind each moment, `write` asks the model for 3 to 5 moments, and
`verify` checks that every number in the text appears in the summary. A failed check is retried
once, then replaced by a template review. It is tested on simulated games until M4 provides
real ones.

## 5. Evaluations (spec 9.5)

- **`pnpm ai:sim -- --games N --bots llm,hard,medium`** reports:
  - win rate against the heuristic bots;
  - illegal proposals caught;
  - retries and the fallback rate;
  - p50/p95 latency;
  - model calls and tokens per game.

  It stops at `--max-calls` (default 500).
- **`pnpm ai:eval`** runs the rules golden set (`apps/ai-worker/src/eval/golden.ts`): 40 questions, 38 with the chunk ids that answer them and 2 the rules don't cover. It reports:
  - recall@5;
  - citation accuracy;
  - correct "not covered" answers.

  It also runs the coach on simulated games and reports the share of reviews that pass `verify`.

With the fake model, both run in the tests. The done-when numbers come from the developers'
live run.

The offline hashing embedder is a floor, not the target: it matches words, not meaning, so it
ranks broad sections (such as "The big idea") high. With it, recall@5 is 81.6% (measured
2026-12-16), and the integration test asserts at least 75%. The 90% goal needs a real
embedding model.

## 6. Security and privacy

New rows in `docs/THREAT_MODEL.md` (OWASP LLM Top 10) and `docs/DATA_INVENTORY.md`:
- rules questions go to the provider but are never stored (only length, latency and cited ids
  are logged);
- the bot's view goes with labels instead of names;
- no chat or user text reaches the model except the rules question itself, passed as delimited
  data;
- model output is Zod-checked, length-limited, filtered and rendered as text.

## 7. Tests

- **Unit (worker):**
  - the client's response parsing;
  - the guards;
  - the corpus splitter;
  - RRF;
  - every graph with the fake model, including illegal and invalid replies;
  - coach summary, moments and `verify`.
- **Integration:** ingest and hybrid retrieval against real local pgvector with the local embedder.
- **Server:**
  - `llm` bots fall back to Hard with AI off;
  - names never reach an `ai` job;
  - the rules endpoint validates input, rate-limits and falls back.
- **Web:** `ai-api.test.ts` checks that AI stays off unless the server says otherwise
  (error, bad body, no server) and that answers are checked before display; the store tests cover
  thoughts and headlines on the tape. The e2e suite runs with AI off, so the box stays hidden
  there; it was checked by hand in the browser with AI on (How to Play and the table's Quick
  rules).

## 8. Not in this PR

- Storing coach reviews and the "Review my game" button (M4, A1).
- A nightly live evaluation job. It needs a key in CI; add it if the developers want one.
