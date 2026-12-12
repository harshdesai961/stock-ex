import type { SocketError } from '@stock-ex/shared';
import type { Redis } from 'ioredis';

/** Compare-and-set: write (or delete, if ARGV[2] is empty) only if nobody changed the value. */
const CAS = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[2] == '' then redis.call('DEL', KEYS[1]) else redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]) end
return 1`;
const MAX_ATTEMPTS = 5;

/** What a rule decides: refuse, or the new value (null deletes it) plus anything to hand back. */
export type Step<T, R> =
  { ok: false; error: SocketError } | { ok: true; value: T | null; result: R };

/**
 * JSON values in Redis under `<prefix><id>`, expiring `ttl` seconds after the last write.
 * `change` is compare-and-set with retries, so two servers can't both apply a rule to the same
 * starting value. It doesn't queue: callers run it inside `KeyedQueue` so this process tries one
 * change per key at a time.
 */
export class KeyedStore<T> {
  constructor(
    private readonly redis: Redis,
    private readonly prefix: string,
    private readonly ttl: number,
    /** The error when there is nothing to change. */
    private readonly missing: SocketError,
  ) {}

  private key(id: string) {
    return `${this.prefix}${id}`;
  }

  /** Saves a brand-new value; false if the id is already in use. */
  async create(id: string, value: T): Promise<boolean> {
    const result = await this.redis.set(this.key(id), JSON.stringify(value), 'EX', this.ttl, 'NX');
    return result === 'OK';
  }

  async get(id: string): Promise<T | null> {
    const raw = await this.redis.get(this.key(id));
    return raw ? (JSON.parse(raw) as T) : null;
  }

  /** Overwrites the value, whatever it was. Only for writes the room queue already serializes. */
  async put(id: string, value: T): Promise<void> {
    await this.redis.set(this.key(id), JSON.stringify(value), 'EX', this.ttl);
  }

  /** Every id in the store (SCAN, so Redis isn't blocked). Keys with a further ':' are skipped. */
  async ids(): Promise<string[]> {
    const found: string[] = [];
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', `${this.prefix}*`, 'COUNT', 200);
      cursor = next;
      for (const key of keys) {
        const id = key.slice(this.prefix.length);
        if (!id.includes(':')) found.push(id);
      }
    } while (cursor !== '0');
    return found;
  }

  async delete(id: string): Promise<void> {
    await this.redis.del(this.key(id));
  }

  /** Applies `rule` to the current value and saves the result, retrying if another server won. */
  async change<R>(
    id: string,
    rule: (current: T) => Step<T, R>,
  ): Promise<{ ok: false; error: SocketError } | { ok: true; result: R }> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const raw = await this.redis.get(this.key(id));
      if (!raw) return { ok: false, error: this.missing };
      const step = rule(JSON.parse(raw) as T);
      if (!step.ok) return step;
      const written = step.value === null ? '' : JSON.stringify(step.value);
      if ((await this.redis.eval(CAS, 1, this.key(id), raw, written, this.ttl)) === 1) {
        return { ok: true, result: step.result };
      }
    }
    return {
      ok: false,
      error: { code: 'internal', message: 'The room is busy. Please try again.' },
    };
  }
}
