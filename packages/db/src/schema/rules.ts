// The rules assistant's index (spec 9.3, docs/AI_PLAN.md A5 and A7): one row per section of
// our own rules text, never user text. Written by `pnpm ai:ingest`, read by the AI worker and,
// for the full-text fallback, by the game server.
import { sql } from 'drizzle-orm';
import { customType, index, pgTable, text, timestamp, vector } from 'drizzle-orm/pg-core';

/** Embedding size every provider is asked for (A5); the HNSW index needs a fixed one. */
export const EMBEDDING_DIMENSIONS = 1024;

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

export const ruleChunks = pgTable(
  'rule_chunks',
  {
    /** Stable id shown in citations: `rules:6.2`, `rules:R11`, `htp:turn`. */
    id: text('id').primaryKey(),
    /** `rules` (docs/rules/rules.md) or `htp` (the How to Play page). */
    source: text('source').notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    /** sha256 of title + content; ingest re-embeds only when it (or the model) changes. */
    contentHash: text('content_hash').notNull(),
    /** Null until embedded; the full-text half of the search works without it. */
    embeddingModel: text('embedding_model'),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    search: tsvector('search')
      .notNull()
      .generatedAlwaysAs(
        sql`setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', content), 'B')`,
      ),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('rule_chunks_embedding_hnsw').using('hnsw', t.embedding.op('vector_cosine_ops')),
    index('rule_chunks_search_gin').using('gin', t.search),
  ],
);
