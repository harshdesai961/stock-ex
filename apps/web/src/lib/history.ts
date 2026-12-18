import {
  getGameForUser,
  getGameLog,
  getUserStats,
  listGamesForUser,
  type SeatSummary,
} from '@stock-ex/db';
import { RULES_VERSION } from '@stock-ex/engine';
import {
  anonymousName,
  leaderboardResponseSchema,
  leaderboardSchema,
  savedLogSchema,
  savedSettingsSchema,
  type Leaderboard,
  type LeaderboardResponse,
  type ReplayData,
} from '@stock-ex/shared';
import { getDb } from './db';
import { serverEnv } from './env';

// Server code only (it reads the database). Match history, replays and leaderboards for server components (docs/PERSISTENCE_PLAN.md P7 to
// P9). Every read of a game is filtered by the signed-in account, so a game you didn't play is
// simply not found (principle 4).

export const HISTORY_PAGE_SIZE = 20;

/** The name a seat shows: the account's current name, the bot's, "Guest 3" or "Deleted player". */
export function seatName(seat: Pick<SeatSummary, 'kind' | 'accountName' | 'botName' | 'seat'>) {
  if (seat.kind === 'bot') return seat.botName ?? 'Bot';
  if (seat.kind === 'account' && seat.accountName) return seat.accountName;
  return anonymousName(seat.kind, seat.seat);
}

export function historyPage(userId: string, page: number) {
  return listGamesForUser(getDb(), userId, {
    limit: HISTORY_PAGE_SIZE,
    offset: (page - 1) * HISTORY_PAGE_SIZE,
  });
}

/** The newest few games, for the signed-in landing cards. */
export async function listRecentGames(userId: string, limit: number) {
  return (await listGamesForUser(getDb(), userId, { limit, offset: 0 })).games;
}

export function statsOf(userId: string) {
  return getUserStats(getDb(), userId);
}

export function savedGame(userId: string, gameId: string) {
  return getGameForUser(getDb(), userId, gameId);
}

/** Everything the replay viewer needs, or undefined if the account had no seat in the game. */
export async function replayData(userId: string, gameId: string): Promise<ReplayData | undefined> {
  const game = await savedGame(userId, gameId);
  if (!game) return undefined;
  const settings = savedSettingsSchema.safeParse(game.settings);
  const log = savedLogSchema.safeParse(await getGameLog(getDb(), gameId));
  // Rows from our own database are still checked: a bad row shows results without a replay.
  const replayable = settings.success && log.success && game.rulesVersion === RULES_VERSION;
  if (!settings.success) return undefined;
  return {
    gameId: game.id,
    replayable,
    settings: settings.data,
    seed: game.seed,
    finishedAt: game.finishedAt.toISOString(),
    players: game.seats.map((seat) => ({
      id: game.playerIds.get(seat.seat) ?? `seat-${String(seat.seat)}`,
      seat: seat.seat,
      name: seatName(seat),
      isBot: seat.kind === 'bot',
      you: seat.you,
    })),
    log: log.success ? log.data : [],
  };
}

/** A leaderboard from the game server, which owns the Redis boards (P9); null if it is down. */
export async function leaderboard(board: Leaderboard): Promise<LeaderboardResponse | null> {
  const parsed = leaderboardSchema.parse(board);
  try {
    const response = await fetch(new URL(`/api/leaderboards/${parsed}`, serverEnv().SERVER_URL), {
      next: { revalidate: 30 },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return null;
    const body = leaderboardResponseSchema.safeParse(await response.json());
    return body.success ? body.data : null;
  } catch {
    return null;
  }
}

/** "3 Jan 2027, 9:41 pm", in India's time zone. */
export const DATE_TIME = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

export function ordinal(n: number): string {
  const suffix =
    n % 10 === 1 && n !== 11
      ? 'st'
      : n % 10 === 2 && n !== 12
        ? 'nd'
        : n % 10 === 3 && n !== 13
          ? 'rd'
          : 'th';
  return `${String(n)}${suffix}`;
}
