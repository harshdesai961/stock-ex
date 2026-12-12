import { COUNTDOWN_SECONDS, DECISION_SECONDS, GRACE_SECONDS } from '@stock-ex/shared';

/**
 * How long the server's game clocks run. Injected so integration tests can use a short clock
 * through DI (docs/GAME_SERVER_PLAN.md 7) instead of an environment variable.
 */
export interface GameTiming {
  /** "Open the Market" countdown (G5). */
  countdownMs: number;
  /** Trading turns; null uses the room's `turnSeconds` (G1). */
  turnMs: number | null;
  /** Rights offers, privileges and suspensions (G1). */
  decisionMs: number;
  /** A bot moves a random time in this range after its turn starts (G6). */
  botMinMs: number;
  botMaxMs: number;
  /** A seated player who drops mid-game keeps the seat this long before a bot plays it (G2). */
  graceMs: number;
}

export const GAME_TIMING = Symbol('GAME_TIMING');
export const DEFAULT_TIMING: GameTiming = {
  countdownMs: COUNTDOWN_SECONDS * 1000,
  turnMs: null,
  decisionMs: DECISION_SECONDS * 1000,
  botMinMs: 1000,
  botMaxMs: 2500,
  graceMs: GRACE_SECONDS * 1000,
};
