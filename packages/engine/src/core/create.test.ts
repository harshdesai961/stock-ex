import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { COMPANIES, SHARES_PER_COMPANY } from '../config/companies.js';
import { DEFAULT_HOUSE_RULES, DEFAULT_SETTINGS, type GameSettings } from '../config/settings.js';
import { createGame } from './create.js';
import { clockwiseFrom, nextSeat } from './period.js';
import type { EngineResult, GameState, PlayerSetup } from './types.js';

const P1: PlayerSetup = { id: 'p1', seat: 1, name: 'Player 1', isBot: true };
const SEED = '0123456789abcdef0123456789abcdef';
const hexSeed = fc.stringMatching(/^[0-9a-f]{32}$/);

const table = (seats: readonly number[]): PlayerSetup[] =>
  seats.map((seat) => ({ id: `p${seat}`, seat, name: `Player ${seat}`, isBot: seat % 2 === 1 }));

function started(result: EngineResult): GameState {
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
}

describe('createGame', () => {
  it('sets up the opening position (rules.md section 4)', () => {
    const state = started(createGame(DEFAULT_SETTINGS, table([0, 1, 2, 3]), SEED));
    expect(state.period).toBe(1);
    expect(state.version).toBe(0);
    expect(state.phase).toEqual({
      kind: 'TRADING',
      round: 1,
      turnSeat: state.startSeat,
      turnsTaken: 0,
    });
    for (const player of state.players) {
      expect(player.cash).toBe(600_000);
      expect(Object.values(player.holdings)).toEqual([0, 0, 0, 0, 0, 0]);
      expect(player.hand).toHaveLength(10);
    }
    for (const company of COMPANIES) {
      expect(state.companies[company.id]).toEqual({
        price: company.openingPrice,
        bank: SHARES_PER_COMPANY,
        insolvent: false,
        history: [company.openingPrice],
        lastNonZero: company.openingPrice,
      });
    }
  });

  it('deals 10 different cards to each player, with no card in two hands', () => {
    fc.assert(
      fc.property(hexSeed, fc.integer({ min: 2, max: 6 }), (seed, n) => {
        const state = started(
          createGame(DEFAULT_SETTINGS, table([0, 1, 2, 3, 4, 5].slice(0, n)), seed),
        );
        const ids = state.players.flatMap((p) => p.hand.map((c) => c.id));
        expect(ids).toHaveLength(10 * n);
        expect(new Set(ids).size).toBe(ids.length);
      }),
    );
  });

  it('is deterministic: the same seed gives the same game, another seed a different deal', () => {
    const players = table([0, 1, 2, 3, 4, 5]);
    expect(createGame(DEFAULT_SETTINGS, players, SEED)).toEqual(
      createGame(DEFAULT_SETTINGS, players, SEED),
    );
    const a = started(createGame(DEFAULT_SETTINGS, players, SEED));
    const b = started(createGame(DEFAULT_SETTINGS, players, 'f'.repeat(32)));
    expect(a.players.map((p) => p.hand)).not.toEqual(b.players.map((p) => p.hand));
  });

  it('draws the first starting player from the seed, so any seat can start', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const seed = i.toString(16).padStart(32, '0');
      seen.add(started(createGame(DEFAULT_SETTINGS, table([0, 2, 5]), seed)).startSeat);
    }
    expect([...seen].sort()).toEqual([0, 2, 5]);
  });

  it('keeps players sorted by seat and accepts gaps between seats', () => {
    const state = started(createGame(DEFAULT_SETTINGS, table([5, 1, 3]), SEED));
    expect(state.players.map((p) => p.seat)).toEqual([1, 3, 5]);
  });

  it('reports the deal in PERIOD_STARTED and never changes its inputs', () => {
    const players = table([0, 1]);
    const frozen = JSON.stringify(players);
    const result = createGame(DEFAULT_SETTINGS, players, SEED);
    expect(JSON.stringify(players)).toBe(frozen);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.events.map((e) => e.type)).toEqual(['GAME_STARTED', 'PERIOD_STARTED']);
    const deal = result.events[1];
    if (deal?.type !== 'PERIOD_STARTED') throw new Error('expected PERIOD_STARTED');
    for (const p of result.state.players) {
      expect(deal.hands[p.id]).toEqual(p.hand.map((c) => c.id));
    }
  });

  it('respects maxWindfallsPerHand (R10)', () => {
    for (const cap of [0, 1]) {
      const settings: GameSettings = {
        ...DEFAULT_SETTINGS,
        houseRules: { ...DEFAULT_HOUSE_RULES, maxWindfallsPerHand: cap },
      };
      fc.assert(
        fc.property(hexSeed, (seed) => {
          const state = started(createGame(settings, table([0, 1, 2, 3, 4, 5]), seed));
          for (const p of state.players) {
            expect(p.hand).toHaveLength(10);
            expect(p.hand.filter((c) => c.kind === 'windfall').length).toBeLessThanOrEqual(cap);
          }
        }),
        { numRuns: 50 },
      );
    }
  });

  it.each([
    ['BAD_SEED', DEFAULT_SETTINGS, table([0, 1]), 'not-a-seed'],
    ['BAD_SEED', DEFAULT_SETTINGS, table([0, 1]), SEED.toUpperCase()],
    ['BAD_SETTINGS', { ...DEFAULT_SETTINGS, periods: 0 }, table([0, 1]), SEED],
    ['BAD_SETTINGS', { ...DEFAULT_SETTINGS, periods: 21 }, table([0, 1]), SEED],
    ['BAD_SETTINGS', { ...DEFAULT_SETTINGS, startingCash: 599_999 }, table([0, 1]), SEED],
    ['BAD_SETTINGS', { ...DEFAULT_SETTINGS, startingCash: 1_000_000.5 }, table([0, 1]), SEED],
    [
      'BAD_SETTINGS',
      { ...DEFAULT_SETTINGS, houseRules: { ...DEFAULT_HOUSE_RULES, maxWindfallsPerHand: -1 } },
      table([0, 1]),
      SEED,
    ],
    ['BAD_PLAYERS', DEFAULT_SETTINGS, table([0]), SEED],
    ['BAD_PLAYERS', DEFAULT_SETTINGS, table([0, 1, 2, 3, 4, 5, 5]), SEED],
    ['BAD_PLAYERS', DEFAULT_SETTINGS, table([0, 6]), SEED],
    ['BAD_PLAYERS', DEFAULT_SETTINGS, [...table([0]), { ...P1, id: 'p0' }], SEED],
    ['BAD_PLAYERS', DEFAULT_SETTINGS, [...table([0]), { ...P1, name: '' }], SEED],
  ] as const)('rejects a bad setup with %s', (code, settings, players, seed) => {
    const result = createGame(settings, players, seed);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(code);
  });
});

describe('seats', () => {
  const players = table([4, 0, 2]);

  it('orders players clockwise from a seat, wrapping round', () => {
    expect(clockwiseFrom(players, 2).map((p) => p.seat)).toEqual([2, 4, 0]);
    expect(clockwiseFrom(players, 0).map((p) => p.seat)).toEqual([0, 2, 4]);
    expect(() => clockwiseFrom(players, 1)).toThrow(RangeError);
  });

  it('finds the next occupied seat', () => {
    expect(nextSeat(players, 0)).toBe(2);
    expect(nextSeat(players, 4)).toBe(0);
  });
});
