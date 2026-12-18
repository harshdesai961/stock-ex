// Per-account totals (spec section 7, docs/PERSISTENCE_PLAN.md P10). Counts and sums only, so
// no floats: the average placement is placement_sum / games_played, worked out when shown.
import { bigint, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth.js';

export const userStats = pgTable('user_stats', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  gamesPlayed: integer('games_played').notNull().default(0),
  /** Placement 1, shared placements included. */
  wins: integer('wins').notNull().default(0),
  placementSum: integer('placement_sum').notNull().default(0),
  /** Wins in games that count for the leaderboards (P3), to rebuild the all-time board. */
  leaderboardWins: integer('leaderboard_wins').notNull().default(0),
  bestNetWorth: bigint('best_net_worth', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
