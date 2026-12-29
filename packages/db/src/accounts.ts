// Account rights and retention (spec 8 and 12.3, docs/PERSISTENCE_PLAN.md P2, P11 to P13).
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, notExists, sql } from 'drizzle-orm';
import type { Db } from './client.js';
import { accounts, rateLimits, sessions, users, verifications } from './schema/auth.js';
import { gamePlayers, games } from './schema/games.js';
import { profiles } from './schema/profiles.js';
import { userStats } from './schema/stats.js';

/** Games among `ids` (or all games) with no seat linked to an account any more. */
function orphaned(ids?: readonly string[]) {
  const noAccount = notExists(
    sql`(select 1 from ${gamePlayers} where ${gamePlayers.gameId} = ${games.id} and ${gamePlayers.userId} is not null)`,
  );
  return ids ? and(inArray(games.id, [...ids]), noAccount) : noAccount;
}

/**
 * Deletes an account in one transaction (P11): the user row goes, and with it (by cascade) the
 * sessions, sign-in methods, profile and stats; their seats in saved games lose the link (ON
 * DELETE SET NULL); games left with no account seat are deleted with their move logs (P2).
 * Returns how many games were deleted.
 */
export async function deleteAccount(db: Db, userId: string): Promise<{ deletedGames: number }> {
  return db.transaction(async (tx) => {
    const played = await tx
      .select({ gameId: gamePlayers.gameId })
      .from(gamePlayers)
      .where(eq(gamePlayers.userId, userId));
    await tx.delete(users).where(eq(users.id, userId));
    const ids = played.map((p) => p.gameId);
    if (ids.length === 0) return { deletedGames: 0 };
    const deleted = await tx.delete(games).where(orphaned(ids)).returning({ id: games.id });
    return { deletedGames: deleted.length };
  });
}

/** The nightly sweep (P13): any game nobody can open any more. */
export async function deleteGamesWithoutAccounts(db: Db): Promise<number> {
  const deleted = await db.delete(games).where(orphaned()).returning({ id: games.id });
  return deleted.length;
}

/** Longer than any rate-limit window, so a counter still in use is never dropped. */
const RATE_LIMIT_KEPT_MS = 24 * 60 * 60 * 1000;

/**
 * The nightly sweep of short-lived rows: sessions and emailed links past their expiry, and
 * rate-limit counters unused for a day. Nothing else deletes them, and sessions and counters hold
 * IP addresses, which the Privacy Policy says we don't keep after use. Returns how many went.
 */
export async function deleteExpiredRows(db: Db, now = new Date()): Promise<number> {
  const gone = await Promise.all([
    db.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.id }),
    db
      .delete(verifications)
      .where(lt(verifications.expiresAt, now))
      .returning({ id: verifications.id }),
    db
      .delete(rateLimits)
      .where(lt(rateLimits.lastRequest, now.getTime() - RATE_LIMIT_KEPT_MS))
      .returning({ id: rateLimits.id }),
  ]);
  return gone.reduce((sum, rows) => sum + rows.length, 0);
}

/** Records the person's chosen avatar; the caller has checked it against the fixed set. */
export async function setAvatar(db: Db, userId: string, icon: string, color: string) {
  await db
    .update(profiles)
    .set({ avatarIcon: icon, avatarColor: color })
    .where(eq(profiles.userId, userId));
}

/** Records acceptance of the Privacy Policy and Terms at `version` (P14). */
export async function acceptPolicy(db: Db, userId: string, version: string, at = new Date()) {
  await db
    .insert(profiles)
    .values({ userId, policyVersion: version, policyAcceptedAt: at })
    .onConflictDoUpdate({
      target: profiles.userId,
      set: { policyVersion: version, policyAcceptedAt: at },
    });
}

// Inactive accounts (P13).

export interface InactiveAccount {
  userId: string;
  email: string;
  name: string;
  lastActiveAt: Date;
}

/** Accounts inactive since before `cutoff` that have not had the notice yet, oldest first. */
export async function accountsDueNotice(
  db: Db,
  cutoff: Date,
  limit: number,
): Promise<InactiveAccount[]> {
  return db
    .select({
      userId: profiles.userId,
      email: users.email,
      name: users.name,
      lastActiveAt: profiles.lastActiveAt,
    })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId))
    .where(and(lt(profiles.lastActiveAt, cutoff), isNull(profiles.inactivityNoticeAt)))
    .orderBy(asc(profiles.lastActiveAt))
    .limit(limit);
}

/** Marks the notice as sent, only if the account is still inactive since before `cutoff`. */
export async function markNoticeSent(db: Db, userId: string, cutoff: Date, at = new Date()) {
  const rows = await db
    .update(profiles)
    .set({ inactivityNoticeAt: at })
    .where(
      and(
        eq(profiles.userId, userId),
        lt(profiles.lastActiveAt, cutoff),
        isNull(profiles.inactivityNoticeAt),
      ),
    )
    .returning({ userId: profiles.userId });
  return rows.length === 1;
}

/** Accounts noticed before `noticedBefore` and not active since the notice. */
export async function accountsDueDeletion(
  db: Db,
  noticedBefore: Date,
  limit: number,
): Promise<string[]> {
  const rows = await db
    .select({ userId: profiles.userId })
    .from(profiles)
    .where(
      and(
        isNotNull(profiles.inactivityNoticeAt),
        lt(profiles.inactivityNoticeAt, noticedBefore),
        lt(profiles.lastActiveAt, profiles.inactivityNoticeAt),
      ),
    )
    .orderBy(asc(profiles.inactivityNoticeAt))
    .limit(limit);
  return rows.map((r) => r.userId);
}

// Export (P12).

export interface AccountExport {
  format: 'stock-ex account export';
  version: 1;
  generatedAt: string;
  account: { name: string; email: string; emailVerified: boolean; createdAt: string };
  signInMethods: { provider: string; createdAt: string }[];
  profile: {
    avatar: { icon: string | null; color: string | null };
    ageConfirmedAt: string | null;
    policyVersion: string | null;
    policyAcceptedAt: string | null;
    lastActiveAt: string | null;
    inactivityNoticeAt: string | null;
  } | null;
  sessions: {
    createdAt: string;
    expiresAt: string;
    ipAddress: string | null;
    browser: string | null;
  }[];
  stats: {
    gamesPlayed: number;
    wins: number;
    averagePlacement: number | null;
    bestNetWorth: number;
  } | null;
  games: {
    finishedAt: string;
    periods: number;
    players: number;
    seat: string;
    placement: number;
    finalCash: number;
    finalNetWorth: number;
  }[];
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * Everything we hold about an account, as plain JSON (P12). No password hash, no OAuth token,
 * and nothing about other players: in games they appear only as a count.
 */
export async function exportAccount(db: Db, userId: string): Promise<AccountExport | undefined> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return undefined;
  const [methods, [profile], sessionRows, [stats], seats] = await Promise.all([
    db
      .select({ provider: accounts.providerId, createdAt: accounts.createdAt })
      .from(accounts)
      .where(eq(accounts.userId, userId)),
    db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1),
    db
      .select({
        createdAt: sessions.createdAt,
        expiresAt: sessions.expiresAt,
        ipAddress: sessions.ipAddress,
        userAgent: sessions.userAgent,
      })
      .from(sessions)
      .where(eq(sessions.userId, userId))
      .orderBy(desc(sessions.createdAt)),
    db.select().from(userStats).where(eq(userStats.userId, userId)).limit(1),
    db
      .select({
        gameId: games.id,
        finishedAt: games.finishedAt,
        settings: games.settings,
        seat: gamePlayers.seat,
        placement: gamePlayers.placement,
        finalCash: gamePlayers.finalCash,
        finalNetWorth: gamePlayers.finalNetWorth,
        players: sql<number>`(select count(*)::int from ${gamePlayers} gp where gp.game_id = ${games.id})`,
      })
      .from(gamePlayers)
      .innerJoin(games, eq(games.id, gamePlayers.gameId))
      .where(eq(gamePlayers.userId, userId))
      .orderBy(desc(games.finishedAt)),
  ]);
  return {
    format: 'stock-ex account export',
    version: 1,
    generatedAt: new Date().toISOString(),
    account: {
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      createdAt: user.createdAt.toISOString(),
    },
    signInMethods: methods.map((m) => ({
      provider: m.provider === 'credential' ? 'email and password' : m.provider,
      createdAt: m.createdAt.toISOString(),
    })),
    profile: profile
      ? {
          avatar: { icon: profile.avatarIcon, color: profile.avatarColor },
          ageConfirmedAt: iso(profile.ageConfirmedAt),
          policyVersion: profile.policyVersion,
          policyAcceptedAt: iso(profile.policyAcceptedAt),
          lastActiveAt: iso(profile.lastActiveAt),
          inactivityNoticeAt: iso(profile.inactivityNoticeAt),
        }
      : null,
    sessions: sessionRows.map((s) => ({
      createdAt: s.createdAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      ipAddress: s.ipAddress,
      browser: s.userAgent,
    })),
    stats: stats
      ? {
          gamesPlayed: stats.gamesPlayed,
          wins: stats.wins,
          averagePlacement:
            stats.gamesPlayed > 0
              ? Math.round((stats.placementSum / stats.gamesPlayed) * 100) / 100
              : null,
          bestNetWorth: stats.bestNetWorth,
        }
      : null,
    games: seats.map((g) => ({
      finishedAt: g.finishedAt.toISOString(),
      periods: Number((g.settings as { periods?: unknown }).periods ?? 0),
      players: g.players,
      seat: `Seat ${String(g.seat + 1)}`,
      placement: g.placement,
      finalCash: g.finalCash,
      finalNetWorth: g.finalNetWorth,
    })),
  };
}

/**
 * A fixed-window limit kept in Better Auth's `rate_limits` table, for app routes outside
 * /api/auth (the data export). One atomic upsert, so two servers can't both slip under it.
 * Returns true when this request is allowed.
 */
export async function consumeRateLimit(
  db: Db,
  key: string,
  windowMs: number,
  max: number,
  now = Date.now(),
): Promise<boolean> {
  const [row] = await db
    .insert(rateLimits)
    .values({ id: key, key, count: 1, lastRequest: now })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.lastRequest} < ${now - windowMs} then 1 else ${rateLimits.count} + 1 end`,
        lastRequest: sql`case when ${rateLimits.lastRequest} < ${now - windowMs} then ${now} else ${rateLimits.lastRequest} end`,
      },
    })
    .returning({ count: rateLimits.count });
  return (row?.count ?? max + 1) <= max;
}

/** Whether the account signs in with a password (so deleting it asks for that password too). */
export async function hasPassword(db: Db, userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'credential')))
    .limit(1);
  return rows.length > 0;
}
