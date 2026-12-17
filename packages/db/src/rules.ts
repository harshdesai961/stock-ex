// Reads and writes of the rules assistant's index (docs/AI_PLAN.md A5, A7, A11). Every value is
// bound as a parameter by Drizzle; the search text is parsed by websearch_to_tsquery, which
// accepts any input without raising a syntax error.
import { asc, cosineDistance, desc, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import type { Db } from './client.js';
import { EMBEDDING_DIMENSIONS, ruleChunks } from './schema/rules.js';

export interface RuleChunkInput {
  readonly id: string;
  readonly source: 'rules' | 'htp';
  readonly title: string;
  readonly content: string;
  readonly contentHash: string;
}

export interface RuleChunkHit {
  readonly id: string;
  readonly title: string;
  readonly content: string;
}

/** What is stored now, so ingest can skip chunks whose text and model are unchanged. */
export async function ruleChunkState(
  db: Db,
): Promise<Map<string, { contentHash: string; embeddingModel: string | null }>> {
  const rows = await db
    .select({
      id: ruleChunks.id,
      contentHash: ruleChunks.contentHash,
      embeddingModel: ruleChunks.embeddingModel,
    })
    .from(ruleChunks);
  return new Map(rows.map((r) => [r.id, r]));
}

/** Inserts or replaces one chunk; `embedding` null keeps it searchable by text only. */
export async function upsertRuleChunk(
  db: Db,
  chunk: RuleChunkInput,
  embedding: { model: string; vector: readonly number[] } | null,
): Promise<void> {
  if (embedding && embedding.vector.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `embedding has ${String(embedding.vector.length)} dimensions, not ${String(EMBEDDING_DIMENSIONS)}`,
    );
  }
  const values = {
    ...chunk,
    embeddingModel: embedding?.model ?? null,
    embedding: embedding ? [...embedding.vector] : null,
    updatedAt: new Date(),
  };
  await db
    .insert(ruleChunks)
    .values(values)
    .onConflictDoUpdate({ target: ruleChunks.id, set: values });
}

/** Removes chunks whose section no longer exists in the source text. */
export async function deleteRuleChunksExcept(db: Db, keep: readonly string[]): Promise<number> {
  const removed = await db
    .delete(ruleChunks)
    .where(keep.length > 0 ? notInArray(ruleChunks.id, [...keep]) : sql`true`)
    .returning({ id: ruleChunks.id });
  return removed.length;
}

const hitColumns = { id: ruleChunks.id, title: ruleChunks.title, content: ruleChunks.content };

/** Nearest chunks by cosine distance (HNSW index), embedded with `model` only. */
export async function searchRulesByVector(
  db: Db,
  vector: readonly number[],
  model: string,
  limit: number,
): Promise<RuleChunkHit[]> {
  const distance = cosineDistance(ruleChunks.embedding, [...vector]);
  return db
    .select(hitColumns)
    .from(ruleChunks)
    .where(sql`${isNotNull(ruleChunks.embedding)} and ${eq(ruleChunks.embeddingModel, model)}`)
    .orderBy(asc(distance), asc(ruleChunks.id))
    .limit(limit);
}

/**
 * Best full-text matches for any of the question's words (a whole question ANDed together would
 * rarely match); ranking puts chunks with more of them, and title matches, first.
 */
export async function searchRulesByText(
  db: Db,
  query: string,
  limit: number,
): Promise<RuleChunkHit[]> {
  const words = (query.toLowerCase().match(/[a-z0-9]+/g) ?? []).slice(0, 40);
  if (words.length === 0) return [];
  const tsquery = sql`websearch_to_tsquery('english', ${words.join(' or ')})`;
  const rank = sql<number>`ts_rank_cd(${ruleChunks.search}, ${tsquery})`;
  return db
    .select(hitColumns)
    .from(ruleChunks)
    .where(sql`${ruleChunks.search} @@ ${tsquery}`)
    .orderBy(desc(rank), asc(ruleChunks.id))
    .limit(limit);
}

/** Chunks by id, in the order asked for; unknown ids are skipped. */
export async function getRuleChunks(db: Db, ids: readonly string[]): Promise<RuleChunkHit[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select(hitColumns)
    .from(ruleChunks)
    .where(inArray(ruleChunks.id, [...ids]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}
