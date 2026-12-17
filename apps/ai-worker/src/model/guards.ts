import type { Redis } from 'ioredis';
import { NO_MODEL, type ChatModel, type ChatRequest, type ChatResult } from './types.js';

// Spending guards (spec 9.2, docs/AI_PLAN.md A12, OWASP LLM10): every model call takes one unit
// from a per-minute, a per-day and, for bots, a per-game budget. Counted in Redis so the limits
// hold across workers. Over any budget the call is not made and the caller uses its fallback.

export interface Budgets {
  readonly perMinute: number;
  readonly perDay: number;
  readonly perGame: number;
}

export interface Counter {
  /** Adds one to `key` (expiring after `ttlSeconds`) and returns the new count. */
  increment(key: string, ttlSeconds: number): Promise<number>;
}

export class RedisCounter implements Counter {
  constructor(private readonly redis: Redis) {}

  async increment(key: string, ttlSeconds: number): Promise<number> {
    const results = await this.redis.multi().incr(key).expire(key, ttlSeconds, 'NX').exec();
    const count = results?.[0]?.[1];
    // Fails closed: without a count, the budget counts as spent.
    return typeof count === 'number' ? count : Number.MAX_SAFE_INTEGER;
  }
}

export class MemoryCounter implements Counter {
  private readonly counts = new Map<string, number>();

  increment(key: string): Promise<number> {
    const next = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, next);
    return Promise.resolve(next);
  }
}

export class GuardedChat implements ChatModel {
  constructor(
    private readonly model: ChatModel,
    private readonly counter: Counter,
    private readonly budgets: Budgets,
    private readonly now: () => number = Date.now,
  ) {}

  get name(): string {
    return this.model.name;
  }

  async chat<T>(request: ChatRequest<T>): Promise<ChatResult<T>> {
    // Nothing to call, so nothing to count: a worker without a key never spends its budget.
    if (this.model === NO_MODEL) return this.model.chat(request);
    const time = new Date(this.now());
    const day = time.toISOString().slice(0, 10);
    const minute = Math.floor(time.getTime() / 60_000);
    const checks: [string, number, number][] = [
      [`ai:calls:minute:${String(minute)}`, 120, this.budgets.perMinute],
      [`ai:calls:day:${day}`, 2 * 86_400, this.budgets.perDay],
    ];
    if (request.gameCode)
      checks.push([`ai:calls:game:${request.gameCode}`, 86_400, this.budgets.perGame]);
    for (const [key, ttl, max] of checks) {
      if ((await this.counter.increment(key, ttl)) > max) {
        return { ok: false, reason: 'budget', detail: key.split(':')[2] ?? 'budget' };
      }
    }
    return this.model.chat(request);
  }
}
