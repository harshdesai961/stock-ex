import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMING, FAST_TIMING, timingFor } from './timing.js';

describe('timingFor', () => {
  it('uses the normal clock unless the fast one is asked for', () => {
    expect(timingFor({ GAME_CLOCK: 'normal', NODE_ENV: 'production' })).toBe(DEFAULT_TIMING);
    expect(timingFor({ GAME_CLOCK: 'fast', NODE_ENV: 'test' })).toBe(FAST_TIMING);
    expect(timingFor({ GAME_CLOCK: 'fast', NODE_ENV: 'development' })).toBe(FAST_TIMING);
  });

  it('refuses the fast clock in production', () => {
    expect(() => timingFor({ GAME_CLOCK: 'fast', NODE_ENV: 'production' })).toThrow(/tests only/);
  });

  it('keeps the fast clock long enough for a person to click', () => {
    expect(FAST_TIMING.turnMs).toBeGreaterThanOrEqual(3000);
    expect(FAST_TIMING.botMaxMs).toBeLessThan(FAST_TIMING.turnMs ?? 0);
  });
});
