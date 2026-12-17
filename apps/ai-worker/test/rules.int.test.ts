import {
  createDb,
  deleteRuleChunksExcept,
  ruleChunkState,
  searchRulesByText,
  searchRulesByVector,
  upsertRuleChunk,
  type Db,
} from '@stock-ex/db';
import { loadRootEnv } from '@stock-ex/shared/env';
import { afterAll, describe, expect, it } from 'vitest';
import { readCorpus } from '../src/cli/common.js';
import { GOLDEN } from '../src/eval/golden.js';
import { evaluateRetrieval } from '../src/eval/rules-eval.js';
import { localEmbedder } from '../src/model/local.js';
import { ingest } from '../src/rules/ingest.js';
import { retrieve, type RuleSearch } from '../src/rules/retrieve.js';

// Ingest and hybrid retrieval against real Postgres + pgvector. Everything runs inside one
// transaction that is always rolled back, so a developer's own rule_chunks stay as they were.

loadRootEnv();
const { db, sql } = createDb(process.env.DATABASE_URL ?? '', { max: 1 });
afterAll(() => sql.end({ timeout: 5 }));

class Rollback extends Error {}

async function inRollback(test: (tx: Db) => Promise<void>) {
  await db
    .transaction(async (tx) => {
      // The rules functions take the database or a transaction alike.
      await test(tx as unknown as Db);
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
}

describe('rule_chunks on pgvector', () => {
  it('ingests the corpus, skips unchanged chunks and finds the right sections', async () => {
    await inRollback(async (tx) => {
      await deleteRuleChunksExcept(tx, []);
      const store = {
        state: () => ruleChunkState(tx),
        upsert: (
          chunk: Parameters<typeof upsertRuleChunk>[1],
          e: Parameters<typeof upsertRuleChunk>[2],
        ) => upsertRuleChunk(tx, chunk, e),
        deleteExcept: (ids: readonly string[]) => deleteRuleChunksExcept(tx, ids),
      };
      const chunks = readCorpus();
      expect(await ingest(chunks, store, localEmbedder)).toMatchObject({
        embedded: chunks.length,
        removed: 0,
      });
      expect(await ingest(chunks, store, localEmbedder)).toMatchObject({
        embedded: 0,
        unchanged: chunks.length,
      });

      const search: RuleSearch = {
        byVector: (v, model, limit) => searchRulesByVector(tx, v, model, limit),
        byText: (q, limit) => searchRulesByText(tx, q, limit),
      };
      const top = await retrieve(
        'Can I sell shares of an insolvent company?',
        search,
        localEmbedder,
      );
      // Section 5.1 says selling is not allowed while insolvent; 6.2 and How to Play say it too.
      expect(
        top
          .map((h) => h.id)
          .some((id) => ['rules:5.1', 'rules:6.2', 'htp:insolvency'].includes(id)),
      ).toBe(true);

      // Vectors from another embedding model are never compared.
      const [vector = []] = await localEmbedder.embed(['insolvent']);
      expect(await searchRulesByVector(tx, vector, 'some-other-model', 5)).toEqual([]);
      // Any word may match: a question is not an AND of all its words.
      expect((await searchRulesByText(tx, 'debenture zebra', 5)).map((h) => h.id)).toContain(
        'rules:7',
      );

      // The offline embedder sets a floor; a real embedding model should reach 90% (spec 9.5).
      const report = await evaluateRetrieval(GOLDEN, (q) => retrieve(q, search, localEmbedder));
      expect(report.recallAt5).toBeGreaterThanOrEqual(0.75);
    });
  });
});
