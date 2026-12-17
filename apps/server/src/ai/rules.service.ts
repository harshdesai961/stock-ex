import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { createDb, searchRulesByText } from '@stock-ex/db';
import {
  AI_DEADLINES_MS,
  rulesAnswerSchema,
  searchAnswer,
  type RulesAnswer,
} from '@stock-ex/shared';
import { Redis } from 'ioredis';
import { SERVER_ENV, type ServerEnv } from '../config/env.js';
import { AiClient } from './ai-client.js';

// The rules assistant behind POST /api/rules/ask (spec 9.3, docs/AI_PLAN.md A11). Model answers
// come from the worker; when it is slow, down or over budget the server answers with the
// best-matching sections from a full-text search of its own. Model answers are cached for a
// day under a hash of the normalised question. The question itself is never stored or logged.

export const RULES_CACHE_SECONDS = 24 * 60 * 60;
const SEARCH_LIMIT = 5;

/** Same question, same key: case, spacing and trailing punctuation don't matter. */
export function cacheKey(question: string): string {
  const normalised = question
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s?.!]+$/, '')
    .trim();
  return `stockex:rules:${createHash('sha256').update(normalised).digest('hex')}`;
}

@Injectable()
export class RulesService implements OnApplicationShutdown {
  private readonly logger = new Logger(RulesService.name);
  private readonly redis: Redis;
  private readonly database: ReturnType<typeof createDb>;

  constructor(
    @Inject(SERVER_ENV) env: ServerEnv,
    @Inject(AiClient) private readonly ai: AiClient,
  ) {
    this.redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
    this.redis.on('error', () => {
      // A cache miss is harmless; failures are logged per call.
    });
    // As the app role: read-only use of rule_chunks for the fallback.
    this.database = createDb(env.DATABASE_URL, { max: 2 });
  }

  async ask(question: string): Promise<RulesAnswer> {
    const key = cacheKey(question);
    const cached = await this.cached(key);
    if (cached) return cached;
    const answer = await this.ai.run(
      { kind: 'rules', question },
      rulesAnswerSchema,
      AI_DEADLINES_MS.rules,
    );
    if (answer?.mode === 'answer') {
      await this.redis
        .set(key, JSON.stringify(answer), 'EX', RULES_CACHE_SECONDS)
        .catch(() => undefined);
      return answer;
    }
    return answer ?? this.search(question);
  }

  /** The fallback: matching sections from full-text search, with no model involved. */
  async search(question: string): Promise<RulesAnswer> {
    try {
      return searchAnswer(await searchRulesByText(this.database.db, question, SEARCH_LIMIT));
    } catch {
      this.logger.warn('rules search unavailable');
      return searchAnswer([]);
    }
  }

  private async cached(key: string): Promise<RulesAnswer | null> {
    try {
      const raw = await this.redis.get(key);
      if (!raw) return null;
      const parsed = rulesAnswerSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async onApplicationShutdown() {
    await this.redis.quit().catch(() => undefined);
    await this.database.sql.end({ timeout: 5 }).catch(() => undefined);
  }
}
