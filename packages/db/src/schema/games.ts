// Saved games (spec section 7, docs/PERSISTENCE_PLAN.md section 4). A game is written once, by
// the game server's `persist` job, after Game Over, and only if an account holder had a seat
// (P1). It is deleted when no seat links to an account any more (P2).
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';

const at = (name: string) => timestamp(name, { withTimezone: true });

export const games = pgTable(
  'games',
  {
    /** The game server's random game id. */
    id: uuid('id').primaryKey(),
    roomCode: text('room_code').notNull(),
    /** The engine's settings (periods, starting cash, house rules). */
    settings: jsonb('settings').notNull(),
    /** Public: only finished games are stored, and Game Over reveals the seed. */
    seed: text('seed').notNull(),
    /** The engine's RULES_VERSION when the game was played (P6). */
    rulesVersion: integer('rules_version').notNull(),
    status: text('status', { enum: ['finished'] })
      .notNull()
      .default('finished'),
    /** Two or more people seated (P3). */
    countsForLeaderboard: boolean('counts_for_leaderboard').notNull(),
    startedAt: at('started_at').notNull(),
    finishedAt: at('finished_at').notNull(),
  },
  (table) => [index('games_finished_at_idx').on(table.finishedAt)],
);

export const gamePlayers = pgTable(
  'game_players',
  {
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    seat: integer('seat').notNull(),
    /** The per-room member id the move log uses. Not personal: random and per room. */
    playerId: text('player_id').notNull(),
    kind: text('kind', { enum: ['account', 'guest', 'bot'] }).notNull(),
    /** Null for guests and bots, and once the account is deleted. */
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    botName: text('bot_name'),
    botLevel: text('bot_level'),
    /** Whole rupees; bigint because net worth can pass a 32-bit integer's ₹214 crore. */
    finalCash: bigint('final_cash', { mode: 'number' }).notNull(),
    finalNetWorth: bigint('final_net_worth', { mode: 'number' }).notNull(),
    placement: integer('placement').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.seat] }),
    index('game_players_user_id_idx').on(table.userId),
  ],
);

/**
 * The move log: one row per accepted action or timeout, in order. Append-only: the app role may
 * only INSERT and SELECT (see the migration); a row goes only when its whole game is deleted.
 */
export const gameEvents = pgTable(
  'game_events',
  {
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    /** `ACTION` or `TIMEOUT`. */
    type: text('type').notNull(),
    /** The engine's LogEntry. */
    payload: jsonb('payload').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.gameId, table.seq] })],
);
