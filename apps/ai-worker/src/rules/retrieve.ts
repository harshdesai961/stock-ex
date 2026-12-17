import type { RuleChunkHit } from '@stock-ex/db';
import type { Embedder } from '../model/types.js';

// Hybrid retrieval (spec 9.3, docs/AI_PLAN.md section 4): the nearest chunks by meaning and the
// best by words, merged with reciprocal rank fusion. Either half alone still returns results.

export const CANDIDATES = 20;
export const TOP_K = 5;
/** The usual RRF constant: it damps the difference between first and second place. */
export const RRF_K = 60;

export interface RuleSearch {
  byVector(vector: readonly number[], model: string, limit: number): Promise<RuleChunkHit[]>;
  byText(query: string, limit: number): Promise<RuleChunkHit[]>;
}

/** Fuses ranked lists: each id scores Σ 1 / (k + rank); ties keep first-seen order. */
export function reciprocalRankFusion(lists: readonly (readonly string[])[], k = RRF_K): string[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
    });
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

export async function retrieve(
  question: string,
  search: RuleSearch,
  embedder: Embedder | null,
  topK = TOP_K,
): Promise<RuleChunkHit[]> {
  const [vectorHits, textHits] = await Promise.all([
    embedder
      ? embedder
          .embed([question])
          .then(([vector]) => (vector ? search.byVector(vector, embedder.model, CANDIDATES) : []))
          // A provider outage still leaves the word search.
          .catch(() => [])
      : Promise.resolve([]),
    search.byText(question, CANDIDATES),
  ]);
  const byId = new Map([...vectorHits, ...textHits].map((h) => [h.id, h]));
  return reciprocalRankFusion([vectorHits.map((h) => h.id), textHits.map((h) => h.id)])
    .slice(0, topK)
    .flatMap((id) => {
      const hit = byId.get(id);
      return hit ? [hit] : [];
    });
}
