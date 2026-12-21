// Saved games, history and stats (docs/PERSISTENCE_PLAN.md). Every value is bound as a parameter
// by Drizzle. Reads that serve a person always filter by their own account id.
import type { FinishedGame } from '@stock-ex/shared';
import { and, asc, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Db } from './client.js';
import { users } from './schema/auth.js';
import { gameEvents, gamePlayers, games } from './schema/games.js';
import { profiles } from './schema/profiles.js';
import { userStats } from './schema/stats.js';

/** Rows per INSERT for the move log, well under Postgres's 65,535 bound parameters. */
const EVENTS_PER_INSERT = 1000;

export type SaveResult =
  | {
      saved: true;
      /** Accounts still present, with whether they won, for the leaderboards. */
      accounts: { userId: string; won: boolean }[];
      countsForLeaderboard: boolean;
    }
  | { saved: false; reason: 'already-saved' | 'no-account' };

/**
 * Writes a finished game, its seats, its move log and the stats, in one transaction (P5). A game
 * already saved (a retried job, another server) changes nothing, so a win is never counted
 * twice. An account deleted since the game ended is stored as a null seat; if no account is left,
 * nothing is saved (P2).
 */
export async function saveFinishedGame(
  db: Db,
  game: FinishedGame,
  countsForLeaderboard: boolean,
): Promise<SaveResult> {
  return db.transaction(async (tx) => {
    const wanted = game.seats.flatMap((s) => (s.kind === 'account' && s.userId ? [s.userId] : []));
    const present = wanted.length
      ? new Set(
          (await tx.select({ id: users.id }).from(users).where(inArray(users.id, wanted))).map(
            (u) => u.id,
          ),
        )
      : new Set<string>();
    if (present.size === 0) return { saved: false, reason: 'no-account' } as const;

    const inserted = await tx
      .insert(games)
      .values({
        id: game.gameId,
        roomCode: game.roomCode,
        settings: game.settings,
        seed: game.seed,
        rulesVersion: game.rulesVersion,
        countsForLeaderboard,
        startedAt: new Date(game.startedAt),
        finishedAt: new Date(game.finishedAt),
      })
      .onConflictDoNothing()
      .returning({ id: games.id });
    if (inserted.length === 0) return { saved: false, reason: 'already-saved' } as const;

    const userIdOf = (s: FinishedGame['seats'][number]) =>
      s.kind === 'account' && s.userId && present.has(s.userId) ? s.userId : null;
    await tx.insert(gamePlayers).values(
      game.seats.map((s) => ({
        gameId: game.gameId,
        seat: s.seat,
        playerId: s.playerId,
        kind: s.kind,
        userId: userIdOf(s),
        botName: s.kind === 'bot' ? s.botName : null,
        botLevel: s.kind === 'bot' ? s.botLevel : null,
        finalCash: s.finalCash,
        finalNetWorth: s.finalNetWorth,
        placement: s.placement,
      })),
    );
    for (let from = 0; from < game.log.length; from += EVENTS_PER_INSERT) {
      await tx.insert(gameEvents).values(
        game.log.slice(from, from + EVENTS_PER_INSERT).map((entry, i) => ({
          gameId: game.gameId,
          seq: from + i,
          type: entry.kind,
          payload: entry,
        })),
      );
    }

    const accounts: { userId: string; won: boolean }[] = [];
    const now = new Date();
    for (const seat of game.seats) {
      const userId = userIdOf(seat);
      if (!userId) continue;
      const won = seat.placement === 1;
      accounts.push({ userId, won });
      const fresh = {
        userId,
        gamesPlayed: 1,
        wins: won ? 1 : 0,
        placementSum: seat.placement,
        leaderboardWins: won && countsForLeaderboard ? 1 : 0,
        bestNetWorth: seat.finalNetWorth,
        updatedAt: now,
      };
      await tx
        .insert(userStats)
        .values(fresh)
        .onConflictDoUpdate({
          target: userStats.userId,
          set: {
            gamesPlayed: sql`${userStats.gamesPlayed} + 1`,
            wins: sql`${userStats.wins} + ${fresh.wins}`,
            placementSum: sql`${userStats.placementSum} + ${fresh.placementSum}`,
            leaderboardWins: sql`${userStats.leaderboardWins} + ${fresh.leaderboardWins}`,
            bestNetWorth: sql`greatest(${userStats.bestNetWorth}, ${fresh.bestNetWorth})`,
            updatedAt: now,
          },
        });
      // Playing counts as activity for the inactive-account rule (P13).
      await tx
        .update(profiles)
        .set({ lastActiveAt: now, inactivityNoticeAt: null })
        .where(eq(profiles.userId, userId));
    }
    return { saved: true, accounts, countsForLeaderboard } as const;
  });
}

export interface SeatSummary {
  seat: number;
  kind: 'account' | 'guest' | 'bot';
  /** The account's current display name; null for guests, bots and deleted accounts. */
  accountName: string | null;
  botName: string | null;
  finalCash: number;
  finalNetWorth: number;
  placement: number;
  you: boolean;
}

export interface GameSummary {
  id: string;
  finishedAt: Date;
  startedAt: Date;
  periods: number;
  rulesVersion: number;
  you: SeatSummary;
  seats: SeatSummary[];
}

async function seatsOf(db: Db, gameIds: string[], userId: string) {
  if (gameIds.length === 0) return new Map<string, SeatSummary[]>();
  const rows = await db
    .select({
      gameId: gamePlayers.gameId,
      seat: gamePlayers.seat,
      kind: gamePlayers.kind,
      userId: gamePlayers.userId,
      accountName: users.name,
      botName: gamePlayers.botName,
      finalCash: gamePlayers.finalCash,
      finalNetWorth: gamePlayers.finalNetWorth,
      placement: gamePlayers.placement,
    })
    .from(gamePlayers)
    .leftJoin(users, eq(users.id, gamePlayers.userId))
    .where(inArray(gamePlayers.gameId, gameIds))
    .orderBy(asc(gamePlayers.seat));
  const bySeat = new Map<string, SeatSummary[]>();
  for (const { gameId, userId: owner, ...row } of rows) {
    const list = bySeat.get(gameId) ?? [];
    list.push({ ...row, accountName: row.accountName ?? null, you: owner === userId });
    bySeat.set(gameId, list);
  }
  return bySeat;
}

function summaries(
  rows: {
    id: string;
    finishedAt: Date;
    startedAt: Date;
    settings: unknown;
    rulesVersion: number;
  }[],
  seats: Map<string, SeatSummary[]>,
): GameSummary[] {
  return rows.flatMap((g) => {
    const list = seats.get(g.id) ?? [];
    const you = list.find((s) => s.you);
    if (!you) return [];
    const periods = (g.settings as { periods?: unknown }).periods;
    return [
      {
        id: g.id,
        finishedAt: g.finishedAt,
        startedAt: g.startedAt,
        periods: typeof periods === 'number' ? periods : 0,
        rulesVersion: g.rulesVersion,
        you,
        seats: list,
      },
    ];
  });
}

/** The account's saved games, newest first; one more than `limit` is read to tell if more exist. */
export async function listGamesForUser(
  db: Db,
  userId: string,
  { limit, offset }: { limit: number; offset: number },
): Promise<{ games: GameSummary[]; more: boolean }> {
  const rows = await db
    .select({
      id: games.id,
      finishedAt: games.finishedAt,
      startedAt: games.startedAt,
      settings: games.settings,
      rulesVersion: games.rulesVersion,
    })
    .from(games)
    .innerJoin(gamePlayers, eq(gamePlayers.gameId, games.id))
    .where(eq(gamePlayers.userId, userId))
    .orderBy(desc(games.finishedAt), desc(games.id))
    .limit(limit + 1)
    .offset(offset);
  const page = rows.slice(0, limit);
  const seats = await seatsOf(
    db,
    page.map((g) => g.id),
    userId,
  );
  return { games: summaries(page, seats), more: rows.length > limit };
}

export interface SavedGame extends GameSummary {
  settings: unknown;
  seed: string;
  /** Engine player ids by seat, for the replay. */
  playerIds: Map<number, string>;
}

/** One saved game, only if `userId` had a seat in it; otherwise undefined (not found). */
export async function getGameForUser(
  db: Db,
  userId: string,
  gameId: string,
): Promise<SavedGame | undefined> {
  const [row] = await db
    .select({
      id: games.id,
      finishedAt: games.finishedAt,
      startedAt: games.startedAt,
      settings: games.settings,
      seed: games.seed,
      rulesVersion: games.rulesVersion,
    })
    .from(games)
    .innerJoin(gamePlayers, eq(gamePlayers.gameId, games.id))
    .where(and(eq(games.id, gameId), eq(gamePlayers.userId, userId)))
    .limit(1);
  if (!row) return undefined;
  const seats = await seatsOf(db, [row.id], userId);
  const [summary] = summaries([row], seats);
  if (!summary) return undefined;
  const ids = await db
    .select({ seat: gamePlayers.seat, playerId: gamePlayers.playerId })
    .from(gamePlayers)
    .where(eq(gamePlayers.gameId, gameId));
  return {
    ...summary,
    settings: row.settings,
    seed: row.seed,
    playerIds: new Map(ids.map((r) => [r.seat, r.playerId])),
  };
}

/** The move log of a game, in order. Callers check the viewer's seat first. */
export async function getGameLog(db: Db, gameId: string): Promise<unknown[]> {
  const rows = await db
    .select({ payload: gameEvents.payload })
    .from(gameEvents)
    .where(eq(gameEvents.gameId, gameId))
    .orderBy(asc(gameEvents.seq));
  return rows.map((r) => r.payload);
}

export type UserStats = typeof userStats.$inferSelect;

export async function getUserStats(db: Db, userId: string): Promise<UserStats | undefined> {
  const [row] = await db.select().from(userStats).where(eq(userStats.userId, userId)).limit(1);
  return row;
}

// Leaderboards (P9): Redis holds the boards; these rebuild them and name their entries.

/** Every account's leaderboard wins, for rebuilding the all-time board. */
export async function allTimeWins(db: Db): Promise<{ userId: string; wins: number }[]> {
  const rows = await db
    .select({ userId: userStats.userId, wins: userStats.leaderboardWins })
    .from(userStats)
    .where(sql`${userStats.leaderboardWins} > 0`);
  return rows;
}

/** Wins in counted games finished since `since`, for rebuilding a weekly board. */
export async function winsSince(db: Db, since: Date): Promise<{ userId: string; wins: number }[]> {
  const rows = await db
    .select({ userId: gamePlayers.userId, wins: sql<number>`count(*)::int` })
    .from(gamePlayers)
    .innerJoin(games, eq(games.id, gamePlayers.gameId))
    .where(
      and(
        isNotNull(gamePlayers.userId),
        eq(gamePlayers.placement, 1),
        eq(games.countsForLeaderboard, true),
        gte(games.finishedAt, since),
      ),
    )
    .groupBy(gamePlayers.userId);
  return rows.flatMap((r) => (r.userId ? [{ userId: r.userId, wins: r.wins }] : []));
}

/** Display names and avatars of these accounts; deleted ones are simply missing. */
export async function publicProfiles(
  db: Db,
  userIds: readonly string[],
): Promise<Map<string, { name: string; avatarIcon: string | null; avatarColor: string | null }>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      avatarIcon: profiles.avatarIcon,
      avatarColor: profiles.avatarColor,
    })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .where(inArray(users.id, [...userIds]));
  return new Map(rows.map(({ id, ...rest }) => [id, rest]));
}
