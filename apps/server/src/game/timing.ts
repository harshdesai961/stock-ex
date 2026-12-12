import { COUNTDOWN_SECONDS } from '@stock-ex/shared';

/**
 * How long the server's game clocks run. Injected so integration tests can use a short clock
 * through DI (docs/GAME_SERVER_PLAN.md 7) instead of an environment variable.
 */
export interface GameTiming {
  /** "Open the Market" countdown (G5). */
  countdownMs: number;
}

export const GAME_TIMING = Symbol('GAME_TIMING');
export const DEFAULT_TIMING: GameTiming = { countdownMs: COUNTDOWN_SECONDS * 1000 };
