import {
  PERIODS_MAX,
  PERIODS_MIN,
  SEED_PATTERN,
  STARTING_CASH_MAX,
  STARTING_CASH_MIN,
} from '@stock-ex/engine';
import { z } from 'zod';
import { decisionActionSchema, tradingActionSchema } from './game.js';
import { avatarSchema } from './profile.js';
import { botLevelSchema, houseRulesSchema, memberIdSchema, roomCodeSchema } from './room.js';

// Saved games (docs/PERSISTENCE_PLAN.md): the finished-game record the game server keeps in
// Redis until its `persist` job writes it to Postgres, the replay API's payload and the
// leaderboard API's. Guest nicknames never appear in any of them (P1).

/** Who sat in a seat: an account, a guest (shown only as "Guest 3") or a bot. */
export const SEAT_KINDS = ['account', 'guest', 'bot'] as const;
export const seatKindSchema = z.enum(SEAT_KINDS);
export type SeatKind = z.infer<typeof seatKindSchema>;

/** Games with at least this many people seated (accounts or guests) count on the boards (P3). */
export const LEADERBOARD_MIN_PEOPLE = 2;

/** The engine's settings, as stored with a saved game. */
export const savedSettingsSchema = z
  .object({
    periods: z.number().int().min(PERIODS_MIN).max(PERIODS_MAX),
    startingCash: z.number().int().min(STARTING_CASH_MIN).max(STARTING_CASH_MAX),
    houseRules: houseRulesSchema,
  })
  .strict();
export type SavedSettings = z.infer<typeof savedSettingsSchema>;

/** One accepted move, as the engine logs it (`LogEntry`). */
export const logEntrySchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('ACTION'),
      playerId: memberIdSchema,
      action: z.union([tradingActionSchema, decisionActionSchema]),
    })
    .strict(),
  z.object({ kind: z.literal('TIMEOUT') }).strict(),
]);
export type SavedLogEntry = z.infer<typeof logEntrySchema>;

/** The most log entries a saved game may have: far above any real game (20 periods × 6 seats). */
export const LOG_MAX = 20_000;
export const savedLogSchema = z.array(logEntrySchema).max(LOG_MAX);

/** A saved game's id, as it appears in history links. */
export const gameIdSchema = z.uuid();

const rupees = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const finishedSeatSchema = z
  .object({
    seat: z.number().int().min(0).max(5),
    /** The engine's player id: the per-room member id the log uses. */
    playerId: memberIdSchema,
    kind: seatKindSchema,
    /** Accounts only; never sent to a browser. */
    userId: z.string().min(1).max(128).nullable(),
    botName: z.string().min(1).max(20).nullable(),
    botLevel: botLevelSchema.nullable(),
    finalCash: rupees,
    finalNetWorth: rupees,
    placement: z.number().int().min(1).max(6),
  })
  .strict();
export type FinishedSeat = z.infer<typeof finishedSeatSchema>;

/** What the game server keeps at `stockex:finished:<gameId>` until the game is saved (P5). */
export const finishedGameSchema = z
  .object({
    gameId: z.uuid(),
    roomCode: roomCodeSchema,
    settings: savedSettingsSchema,
    seed: z.string().regex(SEED_PATTERN),
    rulesVersion: z.number().int().min(1),
    startedAt: z.number().int(),
    finishedAt: z.number().int(),
    seats: z.array(finishedSeatSchema).min(2).max(6),
    log: savedLogSchema,
  })
  .strict();
export type FinishedGame = z.infer<typeof finishedGameSchema>;

/** Whether a game with these seats counts on the leaderboards (P3). */
export function countsForLeaderboard(seats: readonly { kind: SeatKind }[]): boolean {
  return seats.filter((s) => s.kind !== 'bot').length >= LEADERBOARD_MIN_PEOPLE;
}

/** The name shown for a seat whose person is not named: "Guest 3" or "Deleted player". */
export function anonymousName(kind: SeatKind, seat: number): string {
  return kind === 'guest' ? `Guest ${String(seat + 1)}` : 'Deleted player';
}

/** `/api/games/<id>/replay`: everything the browser needs to rebuild the game (P7). */
export interface ReplayData {
  gameId: string;
  /** False when the game was saved under older rules; then only the results are shown. */
  replayable: boolean;
  settings: SavedSettings;
  seed: string;
  finishedAt: string;
  /** In seat order; `you` marks the viewer's own seat. */
  players: { id: string; seat: number; name: string; isBot: boolean; you: boolean }[];
  log: SavedLogEntry[];
}

// Leaderboards (P3, P9).

export const LEADERBOARDS = ['week', 'all'] as const;
export const leaderboardSchema = z.enum(LEADERBOARDS);
export type Leaderboard = z.infer<typeof leaderboardSchema>;
export const LEADERBOARD_SIZE = 50;

export const leaderboardEntrySchema = z.object({
  rank: z.int().min(1),
  name: z.string().max(100),
  avatar: avatarSchema,
  wins: z.int().min(0),
});
export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>;

/** GET /api/leaderboards/:board on the game server; the web app checks it on arrival. */
export const leaderboardResponseSchema = z.object({
  board: leaderboardSchema,
  /** Monday of this week (IST) for the weekly board, as YYYY-MM-DD; null for all-time. */
  week: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  entries: z.array(leaderboardEntrySchema).max(LEADERBOARD_SIZE),
});
export type LeaderboardResponse = z.infer<typeof leaderboardResponseSchema>;

const DAY_MS = 86_400_000;
/** India has one time zone and no daylight saving: UTC+05:30. */
const IST_OFFSET_MS = 5.5 * 3_600_000;

/** Monday 00:00 IST of the week containing `now`, as YYYY-MM-DD (the weekly board's key). */
export function istWeekStart(now: number): string {
  const local = now + IST_OFFSET_MS;
  const daysSinceMonday = (new Date(local).getUTCDay() + 6) % 7;
  return new Date(local - daysSinceMonday * DAY_MS).toISOString().slice(0, 10);
}

/** The epoch ms of Monday 00:00 IST for a week key from `istWeekStart`. */
export function istWeekStartMs(week: string): number {
  return Date.parse(`${week}T00:00:00.000Z`) - IST_OFFSET_MS;
}
