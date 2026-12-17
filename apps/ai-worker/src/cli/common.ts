import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createDb,
  deleteRuleChunksExcept,
  ruleChunkState,
  searchRulesByText,
  searchRulesByVector,
  upsertRuleChunk,
  type RuleChunkInput,
} from '@stock-ex/db';
import { loadEnvOrExit, workerEnvSchema, type WorkerEnv } from '@stock-ex/shared/env';
import { GuardedChat, MemoryCounter } from '../model/guards.js';
import { FakeChat, scriptedReply } from '../model/local.js';
import type { ChatModel } from '../model/types.js';
import { splitHowToPlay, splitRules } from '../rules/corpus.js';
import type { IngestStore } from '../rules/ingest.js';
import type { RuleSearch } from '../rules/retrieve.js';
import { chatModelFrom } from '../providers.js';

// Shared set-up for `pnpm ai:ingest`, `ai:eval` and `ai:sim`. These read the same environment
// as the worker but run with FEATURE_AI off too: they are tools for developers.

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

export const CORPUS_FILES = {
  rules: 'docs/rules/rules.md',
  howToPlay: 'apps/web/app/how-to-play/page.tsx',
} as const;

/** The whole corpus (spec 9.3): our rules text and the How to Play page, nothing else. */
export function readCorpus(): RuleChunkInput[] {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed repo paths from CORPUS_FILES
  const read = (path: string) => readFileSync(`${ROOT}${path}`, 'utf8');
  return [...splitRules(read(CORPUS_FILES.rules)), ...splitHowToPlay(read(CORPUS_FILES.howToPlay))];
}

export const workerEnv = (): WorkerEnv => loadEnvOrExit('ai-worker', workerEnvSchema);

export function database(env: WorkerEnv) {
  const { db, sql } = createDb(env.DATABASE_URL, { max: 2 });
  const store: IngestStore = {
    state: () => ruleChunkState(db),
    upsert: (chunk, embedding) => upsertRuleChunk(db, chunk, embedding),
    deleteExcept: (ids) => deleteRuleChunksExcept(db, ids),
  };
  const search: RuleSearch = {
    byVector: (vector, model, limit) => searchRulesByVector(db, vector, model, limit),
    byText: (query, limit) => searchRulesByText(db, query, limit),
  };
  return { store, search, close: () => sql.end({ timeout: 5 }) };
}

/** The configured model (or the scripted fake), capped at `maxCalls` calls for this run. */
export function cappedModel(env: WorkerEnv, fake: boolean, maxCalls: number): ChatModel {
  const model = fake ? new FakeChat(scriptedReply) : chatModelFrom(env);
  return new GuardedChat(model, new MemoryCounter(), {
    perMinute: Number.MAX_SAFE_INTEGER,
    perDay: maxCalls,
    perGame: Number.MAX_SAFE_INTEGER,
  });
}

export const percent = (n: number) => `${(n * 100).toFixed(1)}%`;
