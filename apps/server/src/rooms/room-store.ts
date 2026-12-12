import { randomBytes, randomInt } from 'node:crypto';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@stock-ex/shared';
import { Redis } from 'ioredis';
import { SERVER_ENV, type ServerEnv } from '../config/env.js';
import { KeyedQueue } from '../store/keyed-queue.js';
import { KeyedStore } from '../store/keyed-store.js';
import type { Outcome, RoomState } from './room-rules.js';

/** 5 characters from a 29-letter alphabet: about 20 million codes, picked with crypto. */
export function newRoomCode(): string {
  return Array.from({ length: ROOM_CODE_LENGTH }, () =>
    ROOM_CODE_ALPHABET.charAt(randomInt(ROOM_CODE_ALPHABET.length)),
  ).join('');
}

export function newMemberId(): string {
  return `m_${randomBytes(9).toString('base64url')}`;
}

/**
 * Live rooms in Redis (spec 6). Every change runs through `update`, which applies one rule at a
 * time per room: queued in this process, and compare-and-set across processes, so two clicks
 * on two servers can never both take the last seat. Keys expire after ROOM_TTL_SECONDS without
 * activity; every write renews them.
 */
@Injectable()
export class RoomStore implements OnApplicationShutdown {
  private readonly redis: Redis;
  private readonly store: KeyedStore<RoomState>;

  constructor(
    @Inject(SERVER_ENV) env: ServerEnv,
    @Inject(KeyedQueue) private readonly queue: KeyedQueue,
  ) {
    this.redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    this.store = new KeyedStore(this.redis, 'stockex:room:', env.ROOM_TTL_SECONDS, {
      code: 'not_found',
      message: 'That room doesn’t exist or has closed.',
    });
  }

  /** Saves a brand-new room; false if the code is already in use. */
  create(room: RoomState): Promise<boolean> {
    return this.store.create(room.code, room);
  }

  get(code: string): Promise<RoomState | null> {
    return this.store.get(code);
  }

  /** Codes of every live room. */
  ids(): Promise<string[]> {
    return this.store.ids();
  }

  /** Applies `rule` in the room's queue and saves the result. */
  update(code: string, rule: (room: RoomState) => Outcome): Promise<Outcome> {
    return this.queue.run(code, () => this.change(code, rule));
  }

  /** Like `update`, for callers already running inside the room's queue. */
  async change(code: string, rule: (room: RoomState) => Outcome): Promise<Outcome> {
    const saved = await this.store.change<Outcome>(code, (room) => {
      const outcome = rule(room);
      return outcome.ok ? { ok: true, value: outcome.room, result: outcome } : outcome;
    });
    return saved.ok ? saved.result : saved;
  }

  async onApplicationShutdown() {
    await this.redis.quit().catch(() => undefined);
  }
}
