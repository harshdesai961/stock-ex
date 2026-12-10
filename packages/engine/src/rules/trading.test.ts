import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { COMPANIES, SHARES_PER_COMPANY, type CompanyId } from '../config/companies.js';
import { DEFAULT_SETTINGS } from '../config/settings.js';
import { applyAction, applyTimeout } from '../core/apply.js';
import { createGame } from '../core/create.js';
import { getLegalActions, waitingFor } from '../core/legal.js';
import { clockwiseFrom } from '../core/period.js';
import { companyOf, holdingOf, withCompany } from '../core/state.js';
import type { Action, EngineResult, GameState, PlayerSetup } from '../core/types.js';

const SEED = '0123456789abcdef0123456789abcdef';
const hexSeed = fc.stringMatching(/^[0-9a-f]{32}$/);

const table = (seats: readonly number[]): PlayerSetup[] =>
  seats.map((seat) => ({ id: `p${seat}`, seat, name: `Player ${seat}`, isBot: false }));

function newGame(seats: readonly number[] = [0, 1, 2], seed = SEED): GameState {
  const result = createGame(DEFAULT_SETTINGS, table(seats), seed);
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
}

function current(state: GameState): string {
  const id = waitingFor(state)?.playerIds[0];
  if (id === undefined) throw new Error('nobody to act');
  return id;
}

function act(state: GameState, action: Action, playerId = current(state)): GameState {
  const result = applyAction(state, playerId, action, state.version);
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.state;
}

function errorOf(result: EngineResult): string {
  return result.ok ? 'ok' : result.error.code;
}

const player = (state: GameState, id: string) => {
  const found = state.players.find((p) => p.id === id);
  if (!found) throw new Error(`no player ${id}`);
  return found;
};

describe('buying and selling (rules.md section 5.1)', () => {
  it('buys at the current price from the bank', () => {
    const state = newGame();
    const buyer = current(state);
    const result = applyAction(state, buyer, { type: 'BUY', companyId: 'C3', qty: 5_000 }, 0);
    if (!result.ok) throw new Error(result.error.message);
    const after = result.state;
    expect(player(after, buyer).cash).toBe(600_000 - 5_000 * 40);
    expect(holdingOf(player(after, buyer), 'C3')).toBe(5_000);
    expect(companyOf(after, 'C3').bank).toBe(SHARES_PER_COMPANY - 5_000);
    expect(companyOf(after, 'C3').price).toBe(40);
    expect(after.version).toBe(1);
    expect(after.seq).toBe(1);
    expect(result.events).toEqual([
      {
        type: 'TRADE',
        playerId: buyer,
        side: 'BUY',
        companyId: 'C3',
        qty: 5_000,
        price: 40,
        total: 200_000,
      },
    ]);
  });

  it('sells back to the bank at the current price', () => {
    let state = newGame([0, 1]);
    const trader = current(state);
    state = act(state, { type: 'BUY', companyId: 'C1', qty: 10_000 });
    state = act(state, { type: 'PASS' });
    state = act(state, { type: 'SELL', companyId: 'C1', qty: 4_000 });
    expect(player(state, trader).cash).toBe(600_000 - 200_000 + 80_000);
    expect(holdingOf(player(state, trader), 'C1')).toBe(6_000);
    expect(companyOf(state, 'C1').bank).toBe(SHARES_PER_COMPANY - 6_000);
  });

  it.each([0, -1_000, 500, 1_500, 1_000.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects a quantity of %s',
    (qty) => {
      const state = newGame();
      expect(
        errorOf(applyAction(state, current(state), { type: 'BUY', companyId: 'C1', qty }, 0)),
      ).toBe('BAD_QUANTITY');
      expect(
        errorOf(applyAction(state, current(state), { type: 'SELL', companyId: 'C1', qty }, 0)),
      ).toBe('BAD_QUANTITY');
    },
  );

  it('refuses a buy the cash or the bank cannot cover', () => {
    const state = newGame();
    const buyer = current(state);
    // ₹6,00,000 buys 7,000 Vidya at ₹80, not 8,000.
    expect(
      errorOf(applyAction(state, buyer, { type: 'BUY', companyId: 'C6', qty: 8_000 }, 0)),
    ).toBe('NOT_ENOUGH_CASH');
    expect(applyAction(state, buyer, { type: 'BUY', companyId: 'C6', qty: 7_000 }, 0).ok).toBe(
      true,
    );
    const short = withCompany(state, 'C1', { ...companyOf(state, 'C1'), bank: 2_000 });
    expect(
      errorOf(applyAction(short, buyer, { type: 'BUY', companyId: 'C1', qty: 3_000 }, 0)),
    ).toBe('BANK_SHORT');
  });

  it('refuses selling more than you hold', () => {
    const state = newGame();
    expect(
      errorOf(applyAction(state, current(state), { type: 'SELL', companyId: 'C2', qty: 1_000 }, 0)),
    ).toBe('NOT_ENOUGH_SHARES');
  });

  it('blocks buying and selling an insolvent company (rules.md section 6.2)', () => {
    let state = newGame([0, 1]);
    state = act(state, { type: 'BUY', companyId: 'C4', qty: 1_000 });
    state = act(state, { type: 'PASS' });
    const broke = withCompany(state, 'C4', {
      ...companyOf(state, 'C4'),
      price: 0,
      insolvent: true,
    });
    const trader = current(broke);
    expect(
      errorOf(
        applyAction(broke, trader, { type: 'BUY', companyId: 'C4', qty: 1_000 }, broke.version),
      ),
    ).toBe('INSOLVENT');
    expect(
      errorOf(
        applyAction(broke, trader, { type: 'SELL', companyId: 'C4', qty: 1_000 }, broke.version),
      ),
    ).toBe('INSOLVENT');
    const legal = getLegalActions(broke, trader);
    expect(legal.kind === 'TRADE' && [legal.maxBuy.C4, legal.maxSell.C4]).toEqual([0, 0]);
  });
});

describe('turns and rounds (rules.md section 5)', () => {
  it('goes clockwise from the starting seat for three rounds, then closes trading', () => {
    let state = newGame([0, 2, 5]);
    const order = clockwiseFrom(state.players, state.startSeat).map((p) => p.id);
    const seen: { id: string; round: number }[] = [];
    for (let turn = 0; turn < 9; turn++) {
      expect(state.phase.kind).toBe('TRADING');
      if (state.phase.kind === 'TRADING')
        seen.push({ id: current(state), round: state.phase.round });
      state = act(state, { type: 'PASS' });
    }
    expect(seen.map((s) => s.id)).toEqual([...order, ...order, ...order]);
    expect(seen.map((s) => s.round)).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);
    expect(state.phase).toEqual({ kind: 'TRADING_CLOSED' });
    expect(waitingFor(state)).toBeNull();
    expect(state.version).toBe(9);
  });

  it('reports the end of trading in an event', () => {
    let state = newGame([0, 1]);
    for (let turn = 0; turn < 5; turn++) state = act(state, { type: 'PASS' });
    const last = applyAction(state, current(state), { type: 'PASS' }, state.version);
    expect(last.ok && last.events.map((e) => e.type)).toEqual(['PASSED', 'TRADING_CLOSED']);
    if (!last.ok) return;
    expect(errorOf(applyAction(last.state, 'p0', { type: 'PASS' }, last.state.version))).toBe(
      'WRONG_PHASE',
    );
    expect(errorOf(applyTimeout(last.state, last.state.version))).toBe('NOTHING_PENDING');
    expect(getLegalActions(last.state, 'p0')).toEqual({ kind: 'NONE' });
  });
});

describe('guards', () => {
  it('rejects out-of-turn, unknown, stale and malformed actions, changing nothing', () => {
    const state = newGame();
    const before = JSON.stringify(state);
    const other = state.players.find((p) => p.id !== current(state))?.id ?? '';
    const cases: [string, EngineResult][] = [
      ['NOT_YOUR_TURN', applyAction(state, other, { type: 'PASS' }, 0)],
      ['UNKNOWN_PLAYER', applyAction(state, 'nobody', { type: 'PASS' }, 0)],
      ['STALE_VERSION', applyAction(state, current(state), { type: 'PASS' }, 1)],
      [
        'BAD_ACTION',
        applyAction(state, current(state), { type: 'TAKE_ALL' } as unknown as Action, 0),
      ],
      [
        'BAD_ACTION',
        applyAction(
          state,
          current(state),
          { type: 'BUY', companyId: 'C9' as CompanyId, qty: 1_000 },
          0,
        ),
      ],
      ['BAD_ACTION', applyAction(state, current(state), null as unknown as Action, 0)],
    ];
    for (const [code, result] of cases) expect(errorOf(result)).toBe(code);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('legal actions and timeouts', () => {
  it('offers the player whose turn it is the most they can buy and sell', () => {
    const state = newGame();
    const legal = getLegalActions(state, current(state));
    if (legal.kind !== 'TRADE') throw new Error('expected a trade');
    // ₹6,00,000 at ₹20, 25, 40, 55, 75, 80, rounded down to whole lots.
    expect(Object.values(legal.maxBuy)).toEqual([30_000, 24_000, 15_000, 10_000, 8_000, 7_000]);
    expect(Object.values(legal.maxSell)).toEqual([0, 0, 0, 0, 0, 0]);
    const other = state.players.find((p) => p.id !== current(state))?.id ?? '';
    expect(getLegalActions(state, other)).toEqual({ kind: 'NONE' });
  });

  it('passes for a player who runs out of time, but not with an old version', () => {
    const state = newGame();
    const slow = current(state);
    const result = applyTimeout(state, 0);
    expect(result.ok && result.events).toEqual([
      { type: 'PASSED', playerId: slow, timedOut: true },
    ]);
    if (!result.ok) return;
    expect(current(result.state)).not.toBe(slow);
    // A timer set before the player acted must not pass for the next player too.
    expect(errorOf(applyTimeout(result.state, 0))).toBe('STALE_VERSION');
  });
});

describe('trading properties (random legal play)', () => {
  const choice = fc.record({
    kind: fc.constantFrom('BUY', 'SELL', 'PASS', 'TIMEOUT'),
    companyId: fc.constantFrom(...COMPANIES.map((c) => c.id)),
    share: fc.double({ min: 0, max: 1, noNaN: true }),
  });

  it('conserves shares and net worth, keeps lots whole, and closes after 3 × players turns', () => {
    fc.assert(
      fc.property(
        hexSeed,
        fc.integer({ min: 2, max: 6 }),
        fc.array(choice, { minLength: 18, maxLength: 18 }),
        (seed, n, choices) => {
          let state = newGame([0, 1, 2, 3, 4, 5].slice(0, n), seed);
          const worth = (s: GameState) =>
            s.players.map(
              (p) =>
                p.cash +
                COMPANIES.reduce(
                  (sum, c) => sum + holdingOf(p, c.id) * companyOf(s, c.id).price,
                  0,
                ),
            );
          const startWorth = worth(state);

          for (const pick of choices.slice(0, 3 * n)) {
            const id = current(state);
            const legal = getLegalActions(state, id);
            if (legal.kind !== 'TRADE') throw new Error('expected a trade');
            const { companyId } = pick;
            const limits = new Map(
              Object.entries(pick.kind === 'BUY' ? legal.maxBuy : legal.maxSell),
            );
            const limit = limits.get(companyId) ?? 0;
            const qty = Math.max(1_000, Math.floor((limit * pick.share) / 1_000) * 1_000);
            const result =
              pick.kind === 'TIMEOUT'
                ? applyTimeout(state, state.version)
                : pick.kind === 'PASS' || limit === 0
                  ? applyAction(state, id, { type: 'PASS' }, state.version)
                  : applyAction(state, id, { type: pick.kind, companyId, qty }, state.version);
            if (!result.ok) throw new Error(result.error.message);
            state = result.state;

            for (const c of COMPANIES) {
              const held = state.players.reduce((sum, p) => sum + holdingOf(p, c.id), 0);
              expect(held + companyOf(state, c.id).bank).toBe(SHARES_PER_COMPANY);
            }
            for (const p of state.players) {
              expect(p.cash).toBeGreaterThanOrEqual(0);
              for (const c of COMPANIES) expect(holdingOf(p, c.id) % 1_000).toBe(0);
            }
          }
          // Prices don't move while trading, so trades only swap cash for shares of equal value.
          expect(worth(state)).toEqual(startWorth);
          expect(state.phase.kind).toBe('TRADING_CLOSED');
          expect(state.version).toBe(3 * n);
        },
      ),
      { numRuns: 200 },
    );
  });
});
