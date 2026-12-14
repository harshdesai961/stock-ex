import { COUNTDOWN_SECONDS, DECISION_SECONDS, GRACE_SECONDS } from '@stock-ex/shared';
import type { ServerEnv } from '@stock-ex/shared/env';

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

/**
 * `GAME_CLOCK=fast` (docs/WEB_APP_PLAN.md W9): seconds instead of minutes, so the Playwright
 * multiplayer test can play a whole game. Three timeouts in a row still hand a seat to a bot.
 */
export const FAST_TIMING: GameTiming = {
  countdownMs: 1000,
  turnMs: 3000,
  decisionMs: 1500,
  botMinMs: 100,
  botMaxMs: 300,
  graceMs: 5000,
};

/** The clock the environment asks for. A fast clock in production is refused at startup. */
export function timingFor(env: Pick<ServerEnv, 'GAME_CLOCK' | 'NODE_ENV'>): GameTiming {
  if (env.GAME_CLOCK !== 'fast') return DEFAULT_TIMING;
  if (env.NODE_ENV === 'production') {
    throw new Error('GAME_CLOCK=fast is for tests only; production must use the normal clock.');
  }
  return FAST_TIMING;
}
