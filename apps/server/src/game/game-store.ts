import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { GameState, LogEntry, RngState, Waiting } from '@stock-ex/engine';
import type { SeatControl } from '@stock-ex/shared';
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

/** The game's timings, fixed when it starts, so every server runs the same clock. */
export interface GameClock {
  turnMs: number;
  decisionMs: number;
  /** A bot moves a random time in this range after its turn starts (G6). */
  botMinMs: number;
  botMaxMs: number;
}

/** The current wait and when it ends. */
export interface GameTimer {
  kind: NonNullable<Waiting>['kind'];
  playerIds: string[];
  /** Epoch ms. */
  deadline: number;
  totalMs: number;
}

/** Who plays a seat, and the state a bot needs to play it. */
export interface Seat {
  memberId: string;
  control: SeatControl;
  /** The seat's bot generator, saved after every bot move so its choices replay exactly. */
  rng: RngState;
  /** The owner's timeouts in a row (G4); a move of theirs resets it. */
  idle: number;
}

/**
 * Everything the server keeps about a running game (docs/GAME_SERVER_PLAN.md 4.2). Secret: only
 * `projectForPlayer` views of `state` ever leave the server.
 */
export interface GameSnapshot {
  /** Random id, for logs and (M4) the database. */
  gameId: string;
  /** When the market opened (epoch ms), for the table clock. Missing on older snapshots. */
  startedAt?: number;
  state: GameState;
  /** Accepted moves in order, so `replay` can rebuild or check the game. */
  log: LogEntry[];
  /** The last RECENT_MOVES accepted moves, oldest first. */
  recent: RecentMove[];
  clock: GameClock;
  /** Null once nobody is waited on (Game Over). */
  timer: GameTimer | null;
  /** One per player, in seat order. Every seat has a generator, so a bot can take any over. */
  seats: Seat[];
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
