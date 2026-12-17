import {
  BOT_LEVELS,
  DEFAULT_SETTINGS,
  MAX_WINDFALLS_LIMIT,
  PERIODS_MAX,
  PERIODS_MIN,
  STARTING_CASH_MAX,
  STARTING_CASH_MIN,
} from '@stock-ex/engine';
import { z } from 'zod';
import type { ChatMessage } from './chat.js';

// Room lobby contracts (spec 6, 10.4), shared by the game server and the browser.

/** No 0/O, 1/I/L or U/V lookalikes, so a code read aloud or off a screen is typed right. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTWXYZ23456789';
export const ROOM_CODE_LENGTH = 5;
export const MIN_SEATS = 2;
export const MAX_SEATS = 6;
export const MAX_SPECTATORS = 10;

export const roomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`), 'That isn’t a room code.');

/** Trading-turn lengths the host may pick (docs/GAME_SERVER_PLAN.md, G1). */
export const TURN_SECONDS = [30, 45, 60, 90] as const;
export const DEFAULT_TURN_SECONDS = 45;
/** Rights offers, Chairman/Director withdrawals and Share Suspended always get this long (G1). */
export const DECISION_SECONDS = 20;
/** "Open the Market" counts down this long; the host can cancel it (G5). */
export const COUNTDOWN_SECONDS = 3;
/** A player who drops mid-game keeps their seat this long before a bot plays it (G2). */
export const GRACE_SECONDS = 60;
/** Timeouts in a row before a bot plays the seat (G4). */
export const IDLE_TIMEOUTS_TO_AFK = 3;

/** lobby → countdown → playing → finished. Seats and settings change only in the lobby. */
export const ROOM_STATUSES = ['lobby', 'countdown', 'playing', 'finished'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

/** The engine's house rules (spec 4.10); limits come from the engine so the two never drift. */
export const houseRulesSchema = z
  .object({
    currencyMode: z.enum(['flat', 'scaled']),
    debentureRedeemPrice: z.enum(['opening', 'lastNonZero']),
    directorMayWithdrawAnyOwnCard: z.boolean(),
    maxWindfallsPerHand: z.number().int().min(0).max(MAX_WINDFALLS_LIMIT).nullable(),
  })
  .strict();

const settingFields = {
  maxSeats: z.number().int().min(MIN_SEATS).max(MAX_SEATS),
  visibility: z.enum(['private', 'public']),
  /** Spec 8: "Only logged-in users" – guests may still watch. */
  accountsOnly: z.boolean(),
  periods: z.number().int().min(PERIODS_MIN).max(PERIODS_MAX),
  startingCash: z.number().int().min(STARTING_CASH_MIN).max(STARTING_CASH_MAX),
  turnSeconds: z.literal(TURN_SECONDS),
};

/** Lobby and game settings; the host can change them until the market opens. */
export const roomSettingsSchema = z
  .object({
    maxSeats: settingFields.maxSeats.default(4),
    visibility: settingFields.visibility.default('private'),
    accountsOnly: settingFields.accountsOnly.default(false),
    periods: settingFields.periods.default(DEFAULT_SETTINGS.periods),
    startingCash: settingFields.startingCash.default(DEFAULT_SETTINGS.startingCash),
    turnSeconds: settingFields.turnSeconds.default(DEFAULT_TURN_SECONDS),
    houseRules: houseRulesSchema.default({ ...DEFAULT_SETTINGS.houseRules }),
  })
  .strict();
export type RoomSettings = z.infer<typeof roomSettingsSchema>;

/** `room:updateSettings`: only the fields to change; house rules may change one at a time. */
export const roomUpdateSettingsSchema = z
  .object({
    maxSeats: settingFields.maxSeats.optional(),
    visibility: settingFields.visibility.optional(),
    accountsOnly: settingFields.accountsOnly.optional(),
    periods: settingFields.periods.optional(),
    startingCash: settingFields.startingCash.optional(),
    turnSeconds: settingFields.turnSeconds.optional(),
    houseRules: houseRulesSchema.partial().optional(),
  })
  .strict();
export type RoomSettingsUpdate = z.infer<typeof roomUpdateSettingsSchema>;

/**
 * Room bot levels: the engine's heuristic bots, plus `llm` ("AI"), the LangGraph bot that runs
 * in the AI worker with Hard as its fallback (docs/AI_PLAN.md A9).
 */
export const ROOM_BOT_LEVELS = [...BOT_LEVELS, 'llm'] as const;
export const botLevelSchema = z.enum(ROOM_BOT_LEVELS);
export type BotLevel = z.infer<typeof botLevelSchema>;

/** Human-like bot names (spec 9.1), always shown with the 🤖 badge. At most 10 characters. */
export const BOT_NAMES = [
  'Aarav',
  'Diya',
  'Kabir',
  'Meera',
  'Rohan',
  'Anaya',
  'Vihaan',
  'Isha',
  'Arjun',
  'Tara',
  'Neel',
  'Riya',
] as const;

export const roleSchema = z.enum(['player', 'spectator']);
export type RoomRole = z.infer<typeof roleSchema>;

/** Opaque per-room handle for a member. Account and guest ids never leave the server. */
export const memberIdSchema = z.string().regex(/^m_[A-Za-z0-9_-]{12}$/);

export const roomCreateSchema = z.object({ settings: roomSettingsSchema.prefault({}) }).strict();
export const roomJoinSchema = z
  .object({ code: roomCodeSchema, as: roleSchema.default('player') })
  .strict();
export const roomEmptySchema = z.object({}).strict();
export const roomKickSchema = z.object({ memberId: memberIdSchema }).strict();
export const roomAddBotSchema = z.object({ level: botLevelSchema.default('medium') }).strict();
export const roomRemoveBotSchema = z.object({ memberId: memberIdSchema }).strict();

/**
 * After Game Over the host picks: the same table again (new seed, same seats and bots, after the
 * usual countdown) or back to the lobby to change seats and settings.
 */
export const REMATCH_MODES = ['same-table', 'lobby'] as const;
export const roomRematchSchema = z.object({ mode: z.enum(REMATCH_MODES) }).strict();
export type RematchMode = (typeof REMATCH_MODES)[number];

export interface RoomMemberView {
  memberId: string;
  name: string;
  kind: 'user' | 'guest' | 'bot';
  /** Set for bots only. */
  botLevel: BotLevel | null;
  isHost: boolean;
  connected: boolean;
}

/** What every member and spectator of a room sees. Nothing in it is private to anyone. */
export interface RoomView {
  code: string;
  status: RoomStatus;
  /** During the countdown: when the market opens (server clock, epoch ms). Otherwise null. */
  startsAt: number | null;
  settings: RoomSettings;
  /** One entry per seat, in seat order; null is an empty seat. */
  seats: (RoomMemberView | null)[];
  spectators: RoomMemberView[];
}

/** Reply to create/join/takeSeat/watch: the room, plus which member is you. */
export interface RoomJoined {
  room: RoomView;
  you: { memberId: string; role: RoomRole };
  /** The room's recent chat, oldest first. */
  chat: ChatMessage[];
}
