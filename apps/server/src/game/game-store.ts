import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { GameState, LogEntry } from '@stock-ex/engine';
import { Redis } from 'ioredis';
import { SERVER_ENV, type ServerEnv } from '../config/env.js';
import { KeyedStore } from '../store/keyed-store.js';

/** An accepted move, remembered so a resend with the same id gets the same reply. */
export interface RecentMove {
  memberId: string;
  actionId: string;
  /** The game version the move produced. */
  version: number;
}

/**
 * Everything the server keeps about a running game (docs/GAME_SERVER_PLAN.md 4.2). Secret: only
 * `projectForPlayer` views of `state` ever leave the server. Timers, bot generators and seat
 * control join this in later M2 PRs.
 */
export interface GameSnapshot {
  /** Random id, for logs and (M4) the database. */
  gameId: string;
  state: GameState;
  /** Accepted moves in order, so `replay` can rebuild or check the game. */
  log: LogEntry[];
  /** The last RECENT_MOVES accepted moves, oldest first. */
  recent: RecentMove[];
}

/** Game snapshots in Redis at `stockex:game:<room code>`, with the room's TTL. */
@Injectable()
export class GameStore implements OnApplicationShutdown {
  private readonly redis: Redis;
  readonly store: KeyedStore<GameSnapshot>;

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    this.redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    this.store = new KeyedStore(this.redis, 'stockex:game:', env.ROOM_TTL_SECONDS, {
      code: 'not_found',
      message: 'There’s no game running in this room.',
    });
  }

  get(code: string): Promise<GameSnapshot | null> {
    return this.store.get(code);
  }

  async onApplicationShutdown() {
    await this.redis.quit().catch(() => undefined);
  }
}
