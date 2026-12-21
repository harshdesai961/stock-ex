import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { allTimeWins, publicProfiles, winsSince } from '@stock-ex/db';
import {
  avatarOf,
  istWeekStart,
  istWeekStartMs,
  LEADERBOARD_SIZE,
  type Leaderboard,
  type LeaderboardEntry,
  type LeaderboardResponse,
} from '@stock-ex/shared';
import { Redis } from 'ioredis';
import { SERVER_ENV, type ServerEnv } from '../config/env.js';
import { ServerDb } from './server-db.js';

// Leaderboards (docs/PERSISTENCE_PLAN.md P3, P9): Redis sorted sets of account id → wins, one
// all-time and one per IST week. Postgres is the record; these are rebuilt from it when missing
// and every night. Names and avatars are read from Postgres on each request, so a rename or a
// deleted account shows at once.

const ALL_KEY = 'stockex:lb:wins:all';
const weekKey = (week: string) => `stockex:lb:wins:week:${week}`;
/** A weekly board outlives its week by a week, then expires. */
const WEEK_TTL_SECONDS = 15 * 24 * 3600;

@Injectable()
export class LeaderboardService implements OnApplicationShutdown {
  private readonly logger = new Logger(LeaderboardService.name);
  private readonly redis: Redis;

  constructor(
    @Inject(SERVER_ENV) env: ServerEnv,
    @Inject(ServerDb) private readonly database: ServerDb,
  ) {
    this.redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
  }

  /** Adds the winners of a game that counts (P3), on the all-time board and its week's. */
  async recordWins(userIds: readonly string[], finishedAt: number): Promise<void> {
    if (userIds.length === 0) return;
    const week = weekKey(istWeekStart(finishedAt));
    const multi = this.redis.multi();
    for (const id of userIds) {
      multi.zincrby(ALL_KEY, 1, id);
      multi.zincrby(week, 1, id);
    }
    multi.expire(week, WEEK_TTL_SECONDS);
    await multi.exec();
  }

  /** The top of a board with names and avatars; deleted accounts are dropped from the set. */
  async top(board: Leaderboard, now = Date.now()): Promise<LeaderboardResponse> {
    const week = board === 'week' ? istWeekStart(now) : null;
    const key = week ? weekKey(week) : ALL_KEY;
    if (!(await this.redis.exists(key))) await this.rebuild(board, now);
    // Read a few extra so dropping deleted accounts still fills the page.
    const raw = await this.redis.zrevrange(key, 0, LEADERBOARD_SIZE + 9, 'WITHSCORES');
    // WITHSCORES gives [member, score, member, score, ...].
    const ranked = raw.flatMap((value, i) =>
      i % 2 === 0 ? [{ id: value, wins: Number(raw.at(i + 1)) }] : [],
    );
    const profiles = await publicProfiles(
      this.database.db,
      ranked.map((r) => r.id),
    );
    const gone = ranked.filter((r) => !profiles.has(r.id)).map((r) => r.id);
    if (gone.length > 0) await this.redis.zrem(key, ...gone);

    const entries: LeaderboardEntry[] = [];
    let previous = { wins: -1, rank: 0 };
    for (const { id, wins } of ranked) {
      const profile = profiles.get(id);
      if (!profile || wins <= 0 || entries.length >= LEADERBOARD_SIZE) continue;
      // Standard competition ranking: equal wins share a rank (1, 1, 3).
      const rank = wins === previous.wins ? previous.rank : entries.length + 1;
      previous = { wins, rank };
      entries.push({
        rank,
        name: profile.name,
        avatar: avatarOf(profile.avatarIcon, profile.avatarColor),
        wins,
      });
    }
    return { board, week, entries };
  }

  /** Rebuilds a board from Postgres into a temporary key, then swaps it in. */
  async rebuild(board: Leaderboard, now = Date.now()): Promise<void> {
    const week = istWeekStart(now);
    const key = board === 'week' ? weekKey(week) : ALL_KEY;
    const rows =
      board === 'week'
        ? await winsSince(this.database.db, new Date(istWeekStartMs(week)))
        : await allTimeWins(this.database.db);
    const temp = `${key}:rebuild`;
    const multi = this.redis.multi().del(temp);
    for (const { userId, wins } of rows) multi.zadd(temp, wins, userId);
    if (rows.length > 0) multi.rename(temp, key);
    else multi.del(key);
    if (board === 'week') multi.expire(key, WEEK_TTL_SECONDS);
    await multi.exec();
    this.logger.log({ board, entries: rows.length }, 'leaderboard rebuilt');
  }

  async onApplicationShutdown(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
