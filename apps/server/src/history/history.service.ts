import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { saveFinishedGame } from '@stock-ex/db';
import { countsForLeaderboard, finishedGameSchema } from '@stock-ex/shared';
import { Redis } from 'ioredis';
import { SERVER_ENV, type ServerEnv } from '../config/env.js';
import type { GameSnapshot } from '../game/game-store.js';
import { GameQueue } from '../game/game-queue.js';
import type { RoomState } from '../rooms/room-rules.js';
import { finishedRecord, replayMatches } from './finished.js';
import { LeaderboardService } from './leaderboard.service.js';
import { ServerDb } from './server-db.js';

// Saving finished games (docs/PERSISTENCE_PLAN.md 5.1, P5, P6). At Game Over the record goes to
// its own Redis key, so a same-table rematch can't overwrite it, and a `persist` job writes it
// to Postgres once. The key outlives a failed job for a week; boot re-adds the job.

const PREFIX = 'stockex:finished:';
const KEEP_SECONDS = 7 * 24 * 3600;

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

@Injectable()
export class HistoryService implements OnApplicationShutdown {
  private readonly logger = new Logger(HistoryService.name);
  private readonly redis: Redis;

  constructor(
    @Inject(SERVER_ENV) env: ServerEnv,
    @Inject(GameQueue) private readonly jobs: GameQueue,
    @Inject(LeaderboardService) private readonly boards: LeaderboardService,
    @Inject(ServerDb) private readonly database: ServerDb,
  ) {
    this.redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
  }

  /** Called at Game Over, in the room's queue. Does nothing when no account holder played (P1). */
  async recordFinished(room: RoomState, snapshot: GameSnapshot, now = Date.now()): Promise<void> {
    const record = finishedRecord(room, snapshot, now);
    if (!record) return;
    // NX: a second call (recovery after a crash) keeps the first record and its finish time.
    await this.redis.set(PREFIX + record.gameId, JSON.stringify(record), 'EX', KEEP_SECONDS, 'NX');
    await this.jobs.add({ kind: 'persist', gameId: record.gameId }, 0);
  }

  /** The `persist` job. Throws on a database error, so BullMQ retries it. */
  async persist(gameId: string): Promise<void> {
    const raw = await this.redis.get(PREFIX + gameId);
    if (raw === null) return;
    const parsed = finishedGameSchema.safeParse(parseJson(raw));
    if (!parsed.success || !replayMatches(parsed.data)) {
      // Tampered with, or the engine no longer replays it: keep it out of history (P6).
      this.logger.error({ gameId }, 'a finished game failed its checks and was not saved');
      await this.redis.del(PREFIX + gameId);
      return;
    }
    const game = parsed.data;
    const counts = countsForLeaderboard(game.seats);
    const result = await saveFinishedGame(this.database.db, game, counts);
    if (result.saved && counts) {
      const winners = result.accounts.filter((a) => a.won).map((a) => a.userId);
      // Postgres has the win already; a failure here is mended by the nightly rebuild.
      await this.boards.recordWins(winners, game.finishedAt).catch((error: unknown) => {
        this.logger.warn({ gameId, error }, 'could not update the leaderboards');
      });
    }
    await this.redis.del(PREFIX + gameId);
  }

  /** Game ids whose record is still waiting, for restart recovery. */
  async pending(): Promise<string[]> {
    const ids: string[] = [];
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', `${PREFIX}*`, 'COUNT', 200);
      cursor = next;
      ids.push(...keys.map((k) => k.slice(PREFIX.length)));
    } while (cursor !== '0');
    return ids;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
