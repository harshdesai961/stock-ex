// `pnpm ai:ingest`: index the rules and How to Play into rule_chunks (spec 9.3). Re-embeds only
// chunks whose text or embedding model changed. Without an embedding key it uses the local
// embedder, which the worker then uses too, so retrieval works offline.
import { embedderFrom } from '../providers.js';
import { ingest } from '../rules/ingest.js';
import { database, readCorpus, workerEnv } from './common.js';

const env = workerEnv();
const { store, close } = database(env);
const embedder = embedderFrom(env);
try {
  const chunks = readCorpus();
  const report = await ingest(chunks, store, embedder);
  console.log(
    `[ai:ingest] ${String(report.total)} chunks with ${embedder.model}: ${String(report.embedded)} embedded, ${String(report.unchanged)} unchanged, ${String(report.removed)} removed.`,
  );
} catch (error) {
  console.error(`[ai:ingest] failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
} finally {
  await close();
}
