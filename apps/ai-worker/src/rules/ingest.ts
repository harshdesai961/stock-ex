import type { RuleChunkInput } from '@stock-ex/db';
import type { Embedder } from '../model/types.js';

// `pnpm ai:ingest` (spec 9.3): upsert every chunk, re-embedding only those whose text or
// embedding model changed, and delete chunks whose section is gone.

export interface IngestStore {
  state(): Promise<Map<string, { contentHash: string; embeddingModel: string | null }>>;
  upsert(
    chunk: RuleChunkInput,
    embedding: { model: string; vector: readonly number[] },
  ): Promise<void>;
  deleteExcept(ids: readonly string[]): Promise<number>;
}

export interface IngestReport {
  readonly total: number;
  readonly embedded: number;
  readonly unchanged: number;
  readonly removed: number;
}

const BATCH = 32;

export async function ingest(
  chunks: readonly RuleChunkInput[],
  store: IngestStore,
  embedder: Embedder,
): Promise<IngestReport> {
  const ids = chunks.map((c) => c.id);
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
  if (duplicate) throw new Error(`two chunks share the id ${duplicate}`);
  const stored = await store.state();
  const changed = chunks.filter((c) => {
    const row = stored.get(c.id);
    return row?.contentHash !== c.contentHash || row.embeddingModel !== embedder.model;
  });
  for (let start = 0; start < changed.length; start += BATCH) {
    const batch = changed.slice(start, start + BATCH);
    const vectors = await embedder.embed(batch.map((c) => `${c.title}\n${c.content}`));
    for (const [i, chunk] of batch.entries()) {
      const vector = vectors.at(i);
      if (!vector) throw new Error(`no embedding came back for ${chunk.id}`);
      await store.upsert(chunk, { model: embedder.model, vector });
    }
  }
  const removed = await store.deleteExcept(ids);
  return {
    total: chunks.length,
    embedded: changed.length,
    unchanged: chunks.length - changed.length,
    removed,
  };
}
