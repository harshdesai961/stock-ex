import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { COMPANIES, SHARES_PER_COMPANY, type CompanyId } from '../config/companies.js';
import { DEFAULT_HOUSE_RULES, DEFAULT_SETTINGS, type GameSettings } from '../config/settings.js';
import { applyAction, applyTimeout } from '../core/apply.js';
import { createGame } from '../core/create.js';
import { DECK } from '../core/deck.js';
import { getLegalActions, waitingFor, type LegalActions } from '../core/legal.js';
import { clockwiseFrom } from '../core/period.js';
import { Rng } from '../core/rng.js';
import {
  companyOf,
  holdingOf,
  playerById,
  withCompany,
  withHolding,
  withPlayer,
} from '../core/state.js';
import type { Action, EngineEvent, EngineResult, GameState } from '../core/types.js';
import { currencyAmount } from './resolution.js';
import { companyRoles, trackHoldings } from './roles.js';
import { finalResults } from './scoring.js';

const SEED = '0123456789abcdef0123456789abcdef';
const SUSPEND_1 = 'WF:SHARE_SUSPENDED:1';
const SUSPEND_2 = 'WF:SHARE_SUSPENDED:2';

/** A three-player game; a, b, c are the players in turn order this period. */
function setup(settings: Partial<GameSettings> = {}) {
  const result = createGame(
    { ...DEFAULT_SETTINGS, ...settings },
    [0, 1, 2].map((seat) => ({ id: `p${seat}`, seat, name: `P${seat}`, isBot: false })),
    SEED,
  );
  if (!result.ok) throw new Error(result.error.message);
  const [a, b, c] = clockwiseFrom(result.state.players, result.state.startSeat).map((p) => p.id);
  if (!a || !b || !c) throw new Error('expected three players');
  return { state: result.state, a, b, c };
}

function get(state: GameState, id: string) {
  const player = playerById(state, id);
  if (!player) throw new Error(`no player ${id}`);
  return player;
}

/** Sets every player's hand: one list of card ids per player, in the order given. */
function deal(state: GameState, hands: Record<string, readonly string[]>): GameState {
  return Object.entries(hands).reduce((s, [id, cardIds]) => {
    const hand = cardIds.map((cardId) => {
      const card = DECK.find((c) => c.id === cardId);
      if (!card) throw new Error(`no card ${cardId}`);
      return card;
    });
    return withPlayer(s, { ...get(s, id), hand });
  }, state);
}

function giveShares(state: GameState, id: string, companyId: CompanyId, qty: number): GameState {
  const player = get(state, id);
  const company = companyOf(state, companyId);
  return withCompany(
    withPlayer(state, withHolding(player, companyId, holdingOf(player, companyId) + qty)),
    companyId,
    { ...company, bank: company.bank - qty },
  );
}

/** Passes every remaining trading turn and returns the result of the last one. */
function endTrading(state: GameState): EngineResult {
  let current = state;
  for (;;) {
    const id = waitingFor(current)?.playerIds[0];
    if (id === undefined) throw new Error('nobody to act');
    const result = applyAction(current, id, { type: 'PASS' }, current.version);
    if (
      !result.ok ||
      result.state.phase.kind !== 'TRADING' ||
      result.state.period !== state.period
    ) {
      return result;
    }
    current = result.state;
  }
}

function done(result: EngineResult): GameState {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.state;
}

function eventOf<T extends EngineEvent['type']>(result: EngineResult, type: T) {
  const found = result.ok ? result.events.find((e) => e.type === type) : undefined;
  if (!found) throw new Error(`no ${type} event`);
  return found as Extract<EngineEvent, { type: T }>;
}

const code = (result: EngineResult) => (result.ok ? 'ok' : result.error.code);
const act = (state: GameState, id: string, action: Action) =>
  applyAction(state, id, action, state.version);

describe('currency rounding (R4)', () => {
  it.each([
    [600_000, 10, 60_000],
    [25_000, 10, 5_000], // ₹2,500 is an exact half: rounds up
    [24_999, 10, 0],
    [75_000, 10, 10_000], // ₹7,500 rounds up
    [12_000, 10, 0],
    [600_000, 30, 180_000],
    [0, 10, 0],
  ])('%i at %i%% is %i', (cash, percent, expected) => {
    expect(currencyAmount(cash, percent)).toBe(expected);
  });
});

describe('settlement (rules.md section 6, steps 3 and 5 to 9)', () => {
  it('moves prices by the cards in play, applies currency and starts the next period', () => {
    const { state: start, a, b, c } = setup();
    const state = deal(start, {
      [a]: ['C1:+10:1', 'C1:+5:1', 'FX:+:1'],
      [b]: ['C1:-5:1', 'FX:+:2'],
      [c]: ['C6:-30:1', 'FX:-:1'],
    });
    const result = endTrading(state);
    const after = done(result);

    expect(eventOf(result, 'PRICES_SETTLED').changes.filter((ch) => ch.from !== ch.to)).toEqual([
      { companyId: 'C1', from: 20, to: 30, movement: 10, frozen: false },
      { companyId: 'C6', from: 80, to: 50, movement: -30, frozen: false },
    ]);
    // Net +1 currency card: everyone receives 10% of cash.
    expect(eventOf(result, 'CURRENCY_APPLIED')).toMatchObject({ net: 1, percent: 10 });
    expect(after.players.map((p) => p.cash)).toEqual([660_000, 660_000, 660_000]);
    expect(companyOf(after, 'C1').history).toEqual([20, 30]);
    // Period 2: the start moves one seat clockwise and everyone has a fresh hand.
    expect(after.period).toBe(2);
    expect(after.startSeat).toBe(get(after, b).seat);
    expect(after.phase).toEqual({
      kind: 'TRADING',
      round: 1,
      turnSeat: after.startSeat,
      turnsTaken: 0,
    });
    expect(after.players.every((p) => p.hand.length === 10)).toBe(true);
    expect(result.ok && result.events.at(-1)?.type).toBe('PERIOD_STARTED');
  });

  it('scales currency with the net under the scaled house rule, and charges on a negative net', () => {
    const scaled = setup({ houseRules: { ...DEFAULT_HOUSE_RULES, currencyMode: 'scaled' } });
    const up = deal(scaled.state, {
      [scaled.a]: ['FX:+:1', 'FX:+:2'],
      [scaled.b]: ['FX:+:3'],
      [scaled.c]: ['FX:-:1'],
    });
    expect(done(endTrading(up)).players.map((p) => p.cash)).toEqual([720_000, 720_000, 720_000]);

    const flat = setup();
    const down = deal(flat.state, { [flat.a]: ['FX:-:1'], [flat.b]: [], [flat.c]: [] });
    const result = endTrading(down);
    expect(eventOf(result, 'CURRENCY_APPLIED').adjustments).toEqual({
      [flat.a]: -60_000,
      [flat.b]: -60_000,
      [flat.c]: -60_000,
    });
  });

  it('makes a company insolvent at 0 and brings it back on a later rise (section 6.2)', () => {
    const { state: start, a, b, c } = setup();
    const crash = deal(start, { [a]: ['C1:-10:1', 'C1:-10:2'], [b]: ['C1:-5:1'], [c]: [] });
    const result = endTrading(crash);
    const after = done(result);
    expect(companyOf(after, 'C1')).toMatchObject({ price: 0, insolvent: true, lastNonZero: 20 });
    expect(eventOf(result, 'INSOLVENCY_CHANGED')).toEqual({
      type: 'INSOLVENCY_CHANGED',
      companyId: 'C1',
      insolvent: true,
    });

    // Period 2: a +5 lifts it to ₹5 and it trades again.
    const order = clockwiseFrom(after.players, after.startSeat).map((p) => p.id);
    const revive = deal(
      after,
      Object.fromEntries(order.map((id, i) => [id, i === 0 ? ['C1:+5:1'] : []])),
    );
    const back = done(endTrading(revive));
    expect(companyOf(back, 'C1')).toMatchObject({ price: 5, insolvent: false, lastNonZero: 5 });
  });
});

describe('Share Suspended (rules.md section 6, step 4)', () => {
  it('lets each card holder freeze a company in turn, after the movements are known', () => {
    const { state: start, a, b, c } = setup();
    const state = deal(start, {
      [a]: [SUSPEND_1, 'C6:-30:1'],
      [b]: ['C5:-25:1'],
      [c]: [SUSPEND_2],
    });
    const closing = endTrading(state);
    const waiting = done(closing);
    expect(eventOf(closing, 'MOVEMENTS_COMPUTED').movements).toMatchObject({ C5: -25, C6: -30 });
    expect(waitingFor(waiting)).toEqual({ kind: 'SUSPENSION', playerIds: [a] });
    expect(getLegalActions(waiting, a)).toEqual({ kind: 'SUSPENSION', cardId: SUSPEND_1 });
    expect(code(act(waiting, c, { type: 'SUSPEND', companyId: 'C5' }))).toBe('NOT_YOUR_TURN');

    const first = done(act(waiting, a, { type: 'SUSPEND', companyId: 'C6' }));
    expect(waitingFor(first)).toEqual({ kind: 'SUSPENSION', playerIds: [c] });
    const result = applyTimeout(first, first.version);
    const after = done(result);
    expect(eventOf(result, 'SUSPENSION_USED')).toMatchObject({
      playerId: c,
      companyId: null,
      timedOut: true,
    });
    expect(companyOf(after, 'C6').price).toBe(80);
    expect(companyOf(after, 'C5').price).toBe(50);
  });

  it('keeps a frozen insolvent company at 0 (R8)', () => {
    const { state: start, a, b, c } = setup();
    const broke = withCompany(start, 'C1', {
      ...companyOf(start, 'C1'),
      price: 0,
      insolvent: true,
    });
    const state = deal(broke, { [a]: [SUSPEND_1, 'C1:+10:1'], [b]: [], [c]: [] });
    const after = done(act(done(endTrading(state)), a, { type: 'SUSPEND', companyId: 'C1' }));
    expect(companyOf(after, 'C1')).toMatchObject({ price: 0, insolvent: true });
  });
});

describe('Chairman and Director (rules.md section 6.1, R3, R6, R11)', () => {
  /** a is Chairman of Vajra (1,00,000), b its Director (60,000). */
  function boardroom() {
    const { state: start, a, b, c } = setup();
    let state = giveShares(start, a, 'C3', 100_000);
    state = giveShares(state, b, 'C3', 60_000);
    state = deal(state, {
      [a]: ['C3:+5:1'],
      [b]: ['C3:-15:1', 'C3:+15:1'],
      [c]: ['C3:-15:2', 'C3:+10:1'],
    });
    return { state, a, b, c };
  }

  it('names the roles and lets the Chairman withdraw the most negative card from any hand', () => {
    const { state, a, b, c } = boardroom();
    const closing = endTrading(state);
    const deciding = done(closing);
    expect(eventOf(closing, 'ROLES_ASSIGNED').roles.find((r) => r.companyId === 'C3')).toEqual({
      companyId: 'C3',
      chairmanId: a,
      directorId: b,
    });
    // Two −15s: the first clockwise from the starting player is b's (R6).
    expect(getLegalActions(deciding, a)).toEqual({
      kind: 'PRIVILEGES',
      choices: [{ companyId: 'C3', role: 'CHAIRMAN', cardIds: ['C3:-15:1'] }],
    });
    expect(waitingFor(deciding)).toEqual({ kind: 'PRIVILEGE', playerIds: [a] });
    expect(code(act(deciding, a, { type: 'PRIVILEGE', companyId: 'C3', cardId: 'C3:-15:2' }))).toBe(
      'CARD_NOT_PLAYABLE',
    );
    expect(code(act(deciding, c, { type: 'PRIVILEGE', companyId: 'C3', cardId: null }))).toBe(
      'NOT_YOUR_TURN',
    );

    const result = act(deciding, a, { type: 'PRIVILEGE', companyId: 'C3', cardId: 'C3:-15:1' });
    expect(eventOf(result, 'CARD_WITHDRAWN')).toMatchObject({
      playerId: a,
      role: 'CHAIRMAN',
      fromPlayerId: b,
    });
    // One withdrawal per company, so the Director doesn't act: +5 +15 −15 +10 = +15.
    expect(companyOf(done(result), 'C3').price).toBe(55);
  });

  it('gives the Director a turn when the Chairman declines', () => {
    const { state, a, b } = boardroom();
    const deciding = done(endTrading(state));
    const directors = done(act(deciding, a, { type: 'PRIVILEGE', companyId: 'C3', cardId: null }));
    expect(directors.phase).toMatchObject({ kind: 'PRIVILEGES', step: 'DIRECTORS' });
    // Any of their own Vajra cards by default.
    expect(getLegalActions(directors, b)).toEqual({
      kind: 'PRIVILEGES',
      choices: [{ companyId: 'C3', role: 'DIRECTOR', cardIds: ['C3:-15:1', 'C3:+15:1'] }],
    });
    const after = done(
      act(directors, b, { type: 'PRIVILEGE', companyId: 'C3', cardId: 'C3:+15:1' }),
    );
    // +5 −15 −15 +10 = −15.
    expect(companyOf(after, 'C3').price).toBe(25);
  });

  it('skips a Chairman with no card below zero, so the Director decides (R11)', () => {
    const { state: start, a, b, c } = boardroom();
    const state = deal(start, { [a]: ['C3:+5:1'], [b]: ['C3:+15:1', 'C3:+10:1'], [c]: [] });
    const deciding = done(endTrading(state));
    expect(deciding.phase).toMatchObject({ kind: 'PRIVILEGES', step: 'DIRECTORS' });
    expect(waitingFor(deciding)).toEqual({ kind: 'PRIVILEGE', playerIds: [b] });
    // On timeout a Director withdraws only a card below zero, so nothing goes.
    const result = applyTimeout(deciding, deciding.version);
    expect(eventOf(result, 'PRIVILEGE_DECLINED')).toMatchObject({ playerId: b, timedOut: true });
    expect(companyOf(done(result), 'C3').price).toBe(70);
  });

  it('withdraws the most negative card for a Chairman who runs out of time', () => {
    const { state, a } = boardroom();
    const deciding = done(endTrading(state));
    const result = applyTimeout(deciding, deciding.version);
    expect(eventOf(result, 'CARD_WITHDRAWN')).toMatchObject({
      playerId: a,
      cardId: 'C3:-15:1',
      timedOut: true,
    });
  });

  it('limits a Director to their own most negative card when the house rule is off', () => {
    const {
      state: start,
      a,
      b,
      c,
    } = setup({
      houseRules: { ...DEFAULT_HOUSE_RULES, directorMayWithdrawAnyOwnCard: false },
    });
    let state = giveShares(start, b, 'C2', 50_000);
    state = deal(state, { [a]: [], [b]: ['C2:-5:1', 'C2:-10:1', 'C2:+15:1'], [c]: [] });
    const deciding = done(endTrading(state));
    expect(getLegalActions(deciding, b)).toEqual({
      kind: 'PRIVILEGES',
      choices: [{ companyId: 'C2', role: 'DIRECTOR', cardIds: ['C2:-10:1'] }],
    });
  });

  it('decides every Chairman at once, under one timer (R3)', () => {
    const { state: start, a, b, c } = setup();
    let state = giveShares(start, a, 'C1', 100_000);
    state = giveShares(state, c, 'C2', 100_000);
    state = deal(state, { [a]: [], [b]: ['C1:-10:1', 'C2:-15:1'], [c]: [] });
    const deciding = done(endTrading(state));
    expect(waitingFor(deciding)).toEqual({ kind: 'PRIVILEGE', playerIds: [a, c] });
    const one = done(act(deciding, c, { type: 'PRIVILEGE', companyId: 'C2', cardId: null }));
    expect(waitingFor(one)).toEqual({ kind: 'PRIVILEGE', playerIds: [a] });
  });
});

describe('tie-breaks (R2)', () => {
  it('stamps when a holding reaches 1,00,000, and clears it on falling below', () => {
    const { state: start, a } = setup();
    const at = (state: GameState, seq: number) => ({ ...state, seq });
    const up = trackHoldings(start, at(giveShares(start, a, 'C4', 100_000), 7));
    expect(get(up, a).since.C4).toEqual({ held: 7, chairman: 7 });
    const more = trackHoldings(up, at(giveShares(up, a, 'C4', 5_000), 9));
    expect(get(more, a).since.C4).toEqual({ held: 9, chairman: 7 });
    const down = trackHoldings(more, at(giveShares(more, a, 'C4', -10_000), 12));
    expect(get(down, a).since.C4).toEqual({ held: 12, chairman: null });
  });

  it('makes the first to 1,00,000 Chairman, and the earliest equal holding Director', () => {
    const { state: start, a, b, c } = setup();
    let state = trackHoldings(start, { ...giveShares(start, b, 'C5', 100_000), seq: 3 });
    state = trackHoldings(state, { ...giveShares(state, a, 'C5', 100_000), seq: 5 });
    expect(companyRoles(state, 'C5')).toEqual({ chairmanId: b, directorId: null });

    let directors = trackHoldings(start, { ...giveShares(start, c, 'C2', 70_000), seq: 2 });
    directors = trackHoldings(directors, { ...giveShares(directors, a, 'C2', 70_000), seq: 4 });
    directors = trackHoldings(directors, { ...giveShares(directors, b, 'C2', 60_000), seq: 1 });
    expect(companyRoles(directors, 'C2')).toEqual({ chairmanId: null, directorId: c });
  });
});

describe('game over (rules.md section 6.3)', () => {
  it('ends after the last period with results and the seed, then accepts nothing', () => {
    const { state: start, a, b, c } = setup({ periods: 1 });
    let state = giveShares(start, a, 'C1', 10_000);
    state = withPlayer(state, { ...get(state, a), cash: 400_000 });
    state = deal(state, { [a]: ['C1:+10:1'], [b]: [], [c]: [] });
    const result = endTrading(state);
    const over = done(result);
    expect(eventOf(result, 'GAME_OVER').seed).toBe(SEED);
    expect(over.phase.kind).toBe('GAME_OVER');
    const results = finalResults(over);
    // a: ₹4,00,000 + 10,000 × ₹30 = ₹7,00,000; b and c tie on ₹6,00,000 and share second place.
    expect(results.map((r) => [r.playerId, r.placement, r.netWorth])).toEqual([
      [a, 1, 700_000],
      ...[b, c].sort((x, y) => get(over, x).seat - get(over, y).seat).map((id) => [id, 2, 600_000]),
    ]);
    expect(results[0]?.holdingsValue.C1).toBe(300_000);
    expect(code(act(over, a, { type: 'PASS' }))).toBe('WRONG_PHASE');
    expect(code(applyTimeout(over, over.version))).toBe('NOTHING_PENDING');
    expect(getLegalActions(over, a)).toEqual({ kind: 'NONE' });
    expect(waitingFor(over)).toBeNull();
  });

  it('breaks a net-worth tie on cash', () => {
    const { state: start, a, b, c } = setup();
    // a: ₹5,00,000 cash + 5,000 × ₹20 = ₹6,00,000. b: ₹6,00,000, all cash. c: ₹5,99,000.
    let state = giveShares(start, a, 'C1', 5_000);
    state = withPlayer(state, { ...get(state, a), cash: 500_000 });
    state = withPlayer(state, { ...get(state, c), cash: 599_000 });
    const placement = (id: string) => finalResults(state).find((r) => r.playerId === id)?.placement;
    expect([placement(b), placement(a), placement(c)]).toEqual([1, 2, 3]);
  });
});

describe('whole games (random legal play)', () => {
  /** Picks a random legal answer for whoever the game waits on, or lets the timer run out. */
  function randomMove(state: GameState, rng: Rng): EngineResult {
    const waiting = waitingFor(state);
    const id = waiting?.playerIds[rng.int(waiting.playerIds.length)];
    if (id === undefined || rng.int(8) === 0) return applyTimeout(state, state.version);
    const legal: LegalActions = getLegalActions(state, id);
    const companies = COMPANIES.map((c) => c.id);
    const anyCompany = () => companies[rng.int(companies.length)] ?? 'C1';
    const lots = (max: number) => rng.int(max / 1_000 + 1) * 1_000;
    let action: Action = { type: 'PASS' };
    switch (legal.kind) {
      case 'TRADE': {
        const companyId = anyCompany();
        const buy = new Map(Object.entries(legal.maxBuy)).get(companyId) ?? 0;
        const sell = new Map(Object.entries(legal.maxSell)).get(companyId) ?? 0;
        const windfall = legal.windfalls[0];
        const pick = rng.int(4);
        if (pick === 0 && buy > 0)
          action = { type: 'BUY', companyId, qty: Math.max(1_000, lots(buy)) };
        if (pick === 1 && sell > 0)
          action = { type: 'SELL', companyId, qty: Math.max(1_000, lots(sell)) };
        if (pick === 2 && windfall?.windfall === 'LOAN_STOCK_MATURED') {
          action = { type: 'PLAY_LOAN_STOCK', cardId: windfall.cardId };
        }
        if (pick === 2 && windfall?.windfall === 'DEBENTURE') {
          action = {
            type: 'PLAY_DEBENTURE',
            cardId: windfall.cardId,
            companyId: windfall.companies[0] ?? 'C1',
          };
        }
        if (pick === 2 && windfall?.windfall === 'RIGHTS_ISSUE') {
          const option = windfall.options[0];
          if (option) {
            action = {
              type: 'PLAY_RIGHTS_ISSUE',
              cardId: windfall.cardId,
              companyId: option.companyId,
              qty: lots(option.maxQty),
            };
          }
        }
        break;
      }
      case 'RIGHTS_OFFER':
        action = { type: 'RIGHTS_OFFER', qty: lots(legal.maxQty) };
        break;
      case 'PRIVILEGES': {
        const choice = legal.choices[0];
        if (!choice) break;
        const cardId = choice.cardIds[rng.int(choice.cardIds.length + 1)] ?? null;
        action = { type: 'PRIVILEGE', companyId: choice.companyId, cardId };
        break;
      }
      case 'SUSPENSION':
        action = { type: 'SUSPEND', companyId: rng.int(2) === 0 ? null : anyCompany() };
        break;
      case 'NONE':
        break;
    }
    return applyAction(state, id, action, state.version);
  }

  it('always reaches Game Over with shares conserved and nothing negative', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[0-9a-f]{32}$/),
        fc.integer({ min: 2, max: 6 }),
        fc.integer({ min: 1, max: 4 }),
        (seed, n, periods) => {
          const created = createGame(
            { ...DEFAULT_SETTINGS, periods },
            [0, 1, 2, 3, 4, 5]
              .slice(0, n)
              .map((seat) => ({ id: `p${seat}`, seat, name: `P${seat}`, isBot: true })),
            seed,
          );
          let state = done(created);
          const rng = Rng.fromSeed(seed);
          let settled = 0;
          for (let step = 0; state.phase.kind !== 'GAME_OVER'; step++) {
            if (step > 2_000) throw new Error('the game did not finish');
            const result = randomMove(state, rng);
            state = done(result);
            if (result.ok)
              settled += result.events.filter((e) => e.type === 'PRICES_SETTLED').length;
            for (const c of COMPANIES) {
              const held = state.players.reduce((sum, p) => sum + holdingOf(p, c.id), 0);
              expect(held + companyOf(state, c.id).bank).toBe(SHARES_PER_COMPANY);
              expect(companyOf(state, c.id).price).toBeGreaterThanOrEqual(0);
            }
            for (const p of state.players) expect(p.cash).toBeGreaterThanOrEqual(0);
          }
          expect(settled).toBe(periods);
          expect(state.period).toBe(periods);
          expect(state.phase.results).toHaveLength(n);
        },
      ),
      { numRuns: 100 },
    );
  });
});
