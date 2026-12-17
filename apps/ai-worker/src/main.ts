import { createDb, searchRulesByText, searchRulesByVector } from '@stock-ex/db';
import { AI_QUEUE, AI_QUEUE_PREFIX } from '@stock-ex/shared';
import { loadEnvOrExit, workerEnvSchema } from '@stock-ex/shared/env';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { createProcessor } from './jobs.js';
import { logger } from './logger.js';
import { GuardedChat, RedisCounter } from './model/guards.js';
import { chatModelFrom, embedderFrom } from './providers.js';

// The AI worker (spec 9.2 to 9.4, docs/AI_PLAN.md): consumes the `ai` queue. Off unless
// FEATURE_AI=true (spec 11.1: zero-account local dev). Logs never contain a prompt, a question
// or model text: only kinds, counts and timings.

const env = loadEnvOrExit('ai-worker', workerEnvSchema);

if (!env.FEATURE_AI) {
  console.warn('[ai-worker] AI features are disabled (FEATURE_AI=false); exiting.');
  process.exit(0);
}

const log = (fields: Record<string, unknown>) => {
  logger.info(fields);
};

const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const { db, sql } = createDb(env.DATABASE_URL, { max: 4 });
const model = new GuardedChat(chatModelFrom(env), new RedisCounter(redis), {
  perMinute: env.AI_CALLS_PER_MINUTE,
  perDay: env.AI_DAILY_CALL_BUDGET,
  perGame: 300,
});
const embedder = embedderFrom(env);
const process_ = createProcessor({
  model,
  embedder,
  search: {
    byVector: (vector, embeddingModel, limit) =>
      searchRulesByVector(db, vector, embeddingModel, limit),
    byText: (query, limit) => searchRulesByText(db, query, limit),
  },
});

const worker = new Worker(
  AI_QUEUE,
  async (job) => {
    const started = Date.now();
    const outcome = await process_(job.data);
    log({ job: outcome.kind, ms: Date.now() - started, ...outcome.log });
    return outcome.result;
  },
  { connection: redis, prefix: AI_QUEUE_PREFIX, concurrency: 8 },
);
worker.on('failed', (job, error) => {
  log({ job: job?.name ?? 'unknown', failed: error.name });
});

log({ started: true, model: model.name, embedder: embedder.model });

let stopping = false;
const stop = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  log({ stopping: signal });
  // Lets running jobs finish; the server falls back for anything still waiting.
  await worker.close();
  await sql.end({ timeout: 5 });
  redis.disconnect();
  process.exit(0);
};
process.on('SIGTERM', () => void stop('SIGTERM'));
process.on('SIGINT', () => void stop('SIGINT'));
