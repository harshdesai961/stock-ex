import { DEFAULT_SETTINGS } from '@stock-ex/engine';
import { describe, expect, it } from 'vitest';
import { BOT_NAMES, roomSettingsSchema, roomUpdateSettingsSchema, TURN_SECONDS } from './room.js';

describe('room settings', () => {
  it("defaults to the engine's settings and a 45-second turn", () => {
    const settings = roomSettingsSchema.parse({});
    expect(settings).toMatchObject({ ...DEFAULT_SETTINGS, turnSeconds: 45, maxSeats: 4 });
  });

  it('accepts only the listed turn lengths and the engine’s limits', () => {
    for (const turnSeconds of TURN_SECONDS) {
      expect(roomSettingsSchema.safeParse({ turnSeconds }).success).toBe(true);
    }
    expect(roomSettingsSchema.safeParse({ turnSeconds: 40 }).success).toBe(false);
    expect(roomSettingsSchema.safeParse({ periods: 0 }).success).toBe(false);
    expect(roomSettingsSchema.safeParse({ startingCash: 100 }).success).toBe(false);
  });

  it('takes partial updates, including one house rule, and nothing unknown', () => {
    expect(roomUpdateSettingsSchema.parse({ houseRules: { currencyMode: 'scaled' } })).toEqual({
      houseRules: { currencyMode: 'scaled' },
    });
    expect(roomUpdateSettingsSchema.safeParse({ seed: 'abc' }).success).toBe(false);
  });
});

describe('bot names', () => {
  it('are unique and fit the 10-character nickname limit', () => {
    expect(new Set(BOT_NAMES.map((n) => n.toLowerCase())).size).toBe(BOT_NAMES.length);
    expect(BOT_NAMES.every((n) => n.length <= 10)).toBe(true);
  });
});
