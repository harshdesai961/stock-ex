import { describe, expect, it } from 'vitest';
import { SHARES_PER_COMPANY, type CompanyId } from '../config/companies.js';
import { DEFAULT_HOUSE_RULES, DEFAULT_SETTINGS, type GameSettings } from '../config/settings.js';
import { applyAction, applyTimeout } from '../core/apply.js';
import { createGame } from '../core/create.js';
import { DECK } from '../core/deck.js';
import { getLegalActions, waitingFor } from '../core/legal.js';
import { clockwiseFrom } from '../core/period.js';
import {
  companyOf,
  holdingOf,
  playerById,
  withCompany,
  withHolding,
  withPlayer,
} from '../core/state.js';
import type { Action, EngineResult, GameState } from '../core/types.js';
import { rightsEntitlement } from './windfalls.js';

const SEED = '0123456789abcdef0123456789abcdef';
const LOAN = 'WF:LOAN_STOCK_MATURED:1';
const DEBENTURE = 'WF:DEBENTURE:1';
const RIGHTS = 'WF:RIGHTS_ISSUE:1';
const SUSPEND = 'WF:SHARE_SUSPENDED:1';

/** A three-player game; a, b, c are the players in turn order (a moves first). */
function setup(settings: GameSettings = DEFAULT_SETTINGS) {
  const result = createGame(
    settings,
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

/** Replaces a player's hand with these cards. */
function giveCards(state: GameState, id: string, cardIds: readonly string[]): GameState {
  const hand = cardIds.map((cardId) => {
    const card = DECK.find((c) => c.id === cardId);
    if (!card) throw new Error(`no card ${cardId}`);
    return card;
  });
  return withPlayer(state, { ...get(state, id), hand });
}

/** Moves shares from the bank to a player, keeping the 2,00,000 total. */
function giveShares(state: GameState, id: string, companyId: CompanyId, qty: number): GameState {
  const player = get(state, id);
  const company = companyOf(state, companyId);
  return withCompany(
    withPlayer(state, withHolding(player, companyId, holdingOf(player, companyId) + qty)),
    companyId,
    { ...company, bank: company.bank - qty },
  );
}

const run = (state: GameState, id: string, action: Action): EngineResult =>
  applyAction(state, id, action, state.version);

function done(result: EngineResult): GameState {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.state;
}

const code = (result: EngineResult) => (result.ok ? 'ok' : result.error.code);
const types = (result: EngineResult) => (result.ok ? result.events.map((e) => e.type) : []);

describe('Loan Stock Matured (rules.md section 7)', () => {
  it('pays ₹1,00,000, spends the card and ends the turn', () => {
    const { state: start, a, b } = setup();
    const state = giveCards(start, a, [LOAN, 'C1:+5:1']);
    const result = run(state, a, { type: 'PLAY_LOAN_STOCK', cardId: LOAN });
    const after = done(result);
    expect(get(after, a).cash).toBe(700_000);
    expect(get(after, a).hand.map((c) => c.id)).toEqual(['C1:+5:1']);
    expect(types(result)).toEqual(['WINDFALL_PLAYED', 'LOAN_STOCK_PAID']);
    expect(waitingFor(after)?.playerIds).toEqual([b]);
  });

  it('needs that card in hand, and the right kind of card', () => {
    const { state: start, a } = setup();
    const state = giveCards(start, a, [DEBENTURE, 'C1:+5:1', SUSPEND]);
    expect(code(run(state, a, { type: 'PLAY_LOAN_STOCK', cardId: LOAN }))).toBe('NO_SUCH_CARD');
    expect(code(run(state, a, { type: 'PLAY_LOAN_STOCK', cardId: DEBENTURE }))).toBe(
      'CARD_NOT_PLAYABLE',
    );
    expect(code(run(state, a, { type: 'PLAY_LOAN_STOCK', cardId: 'C1:+5:1' }))).toBe(
      'CARD_NOT_PLAYABLE',
    );
    // Share Suspended is only used at the end of the period, never as a transaction.
    expect(code(run(state, a, { type: 'PLAY_LOAN_STOCK', cardId: SUSPEND }))).toBe(
      'CARD_NOT_PLAYABLE',
    );
  });
});

describe('Debenture (rules.md section 7)', () => {
  function insolventC4(settings?: GameSettings) {
    const { state: start, a } = setup(settings);
    let state = giveShares(giveCards(start, a, [DEBENTURE]), a, 'C4', 5_000);
    state = withCompany(state, 'C4', {
      ...companyOf(state, 'C4'),
      price: 0,
      insolvent: true,
      lastNonZero: 15,
    });
    return { state, a };
  }

  it('redeems every share in an insolvent company at its opening price', () => {
    const { state, a } = insolventC4();
    const result = run(state, a, { type: 'PLAY_DEBENTURE', cardId: DEBENTURE, companyId: 'C4' });
    const after = done(result);
    expect(get(after, a).cash).toBe(600_000 + 5_000 * 55);
    expect(holdingOf(get(after, a), 'C4')).toBe(0);
    expect(companyOf(after, 'C4').bank).toBe(SHARES_PER_COMPANY);
    expect(result.ok && result.events[1]).toEqual({
      type: 'DEBENTURE_REDEEMED',
      playerId: a,
      companyId: 'C4',
      qty: 5_000,
      price: 55,
      total: 275_000,
    });
  });

  it('pays the last price above 0 with the lastNonZero house rule', () => {
    const { state, a } = insolventC4({
      ...DEFAULT_SETTINGS,
      houseRules: { ...DEFAULT_HOUSE_RULES, debentureRedeemPrice: 'lastNonZero' },
    });
    const after = done(
      run(state, a, { type: 'PLAY_DEBENTURE', cardId: DEBENTURE, companyId: 'C4' }),
    );
    expect(get(after, a).cash).toBe(600_000 + 5_000 * 15);
  });

  it('is not playable on a solvent company, or one you hold none of', () => {
    const { state, a } = insolventC4();
    expect(
      code(run(state, a, { type: 'PLAY_DEBENTURE', cardId: DEBENTURE, companyId: 'C1' })),
    ).toBe('CARD_NOT_PLAYABLE');
    const solvent = withCompany(state, 'C4', {
      ...companyOf(state, 'C4'),
      price: 55,
      insolvent: false,
    });
    expect(
      code(run(solvent, a, { type: 'PLAY_DEBENTURE', cardId: DEBENTURE, companyId: 'C4' })),
    ).toBe('CARD_NOT_PLAYABLE');
  });
});

describe('Rights Issue (rules.md section 7, R1, R7)', () => {
  /** a holds 13,000 Kuber, b 1,000 (entitled to nothing), c 20,000. */
  function holders() {
    const { state: start, a, b, c } = setup();
    let state = giveCards(start, a, [RIGHTS]);
    state = giveShares(state, a, 'C2', 13_000);
    state = giveShares(state, b, 'C2', 1_000);
    state = giveShares(state, c, 'C2', 20_000);
    return { state, a, b, c };
  }

  it('entitles each holder to half their holding in whole lots', () => {
    expect([13_000, 1_000, 20_000, 0].map(rightsEntitlement)).toEqual([6_000, 0, 10_000, 0]);
  });

  it('sells the card holder shares at ₹10, then offers the other holders in turn', () => {
    const { state, a, b, c } = holders();
    const played = run(state, a, {
      type: 'PLAY_RIGHTS_ISSUE',
      cardId: RIGHTS,
      companyId: 'C2',
      qty: 6_000,
    });
    const offering = done(played);
    expect(types(played)).toEqual(['WINDFALL_PLAYED', 'RIGHTS_TAKEN', 'RIGHTS_OFFERED']);
    expect(get(offering, a).cash).toBe(600_000 - 60_000);
    expect(holdingOf(get(offering, a), 'C2')).toBe(19_000);
    expect(get(offering, a).hand).toEqual([]);
    // b holds only 1,000, so has nothing to be offered; c is next.
    expect(waitingFor(offering)).toEqual({ kind: 'RIGHTS_OFFER', playerIds: [c] });
    expect(getLegalActions(offering, c)).toEqual({
      kind: 'RIGHTS_OFFER',
      companyId: 'C2',
      maxQty: 10_000,
    });
    expect(getLegalActions(offering, b)).toEqual({ kind: 'NONE' });

    const answered = run(offering, c, { type: 'RIGHTS_OFFER', qty: 4_000 });
    const after = done(answered);
    expect(types(answered)).toEqual(['RIGHTS_TAKEN']);
    expect(holdingOf(get(after, c), 'C2')).toBe(24_000);
    expect(get(after, c).cash).toBe(600_000 - 40_000);
    expect(companyOf(after, 'C2').bank).toBe(SHARES_PER_COMPANY - 19_000 - 1_000 - 24_000);
    // Back to trading: the card holder's turn is over and b moves next.
    expect(after.phase).toMatchObject({ kind: 'TRADING', turnsTaken: 1 });
    expect(waitingFor(after)?.playerIds).toEqual([b]);
  });

  it('still offers the other holders when the card holder takes none (R1)', () => {
    const { state, a, c } = holders();
    const offering = done(
      run(state, a, { type: 'PLAY_RIGHTS_ISSUE', cardId: RIGHTS, companyId: 'C2', qty: 0 }),
    );
    expect(holdingOf(get(offering, a), 'C2')).toBe(13_000);
    expect(waitingFor(offering)).toEqual({ kind: 'RIGHTS_OFFER', playerIds: [c] });
  });

  it('rejects quantities outside the entitlement and companies that do not qualify', () => {
    const { state, a } = holders();
    const play = (companyId: CompanyId, qty: number) =>
      code(run(state, a, { type: 'PLAY_RIGHTS_ISSUE', cardId: RIGHTS, companyId, qty }));
    expect(play('C2', 7_000)).toBe('BAD_QUANTITY');
    expect(play('C2', 500)).toBe('BAD_QUANTITY');
    expect(play('C2', -1_000)).toBe('BAD_QUANTITY');
    expect(play('C3', 0)).toBe('CARD_NOT_PLAYABLE');
    const broke = withCompany(state, 'C2', {
      ...companyOf(state, 'C2'),
      price: 0,
      insolvent: true,
    });
    expect(
      code(run(broke, a, { type: 'PLAY_RIGHTS_ISSUE', cardId: RIGHTS, companyId: 'C2', qty: 0 })),
    ).toBe('INSOLVENT');
  });

  it('serves the card holder first when the bank runs short, and skips holders it cannot serve', () => {
    const { state: full, a, b } = holders();
    // Pretend the bank has only 5,000 Kuber shares left.
    const state = withCompany(full, 'C2', { ...companyOf(full, 'C2'), bank: 5_000 });
    expect(
      code(
        run(state, a, { type: 'PLAY_RIGHTS_ISSUE', cardId: RIGHTS, companyId: 'C2', qty: 6_000 }),
      ),
    ).toBe('BANK_SHORT');
    const result = run(state, a, {
      type: 'PLAY_RIGHTS_ISSUE',
      cardId: RIGHTS,
      companyId: 'C2',
      qty: 5_000,
    });
    const after = done(result);
    expect(companyOf(after, 'C2').bank).toBe(0);
    // The bank is empty, so c has nothing to take: no offer, and b's turn comes straight away.
    expect(types(result)).toEqual(['WINDFALL_PLAYED', 'RIGHTS_TAKEN']);
    expect(waitingFor(after)).toEqual({ kind: 'TURN', playerIds: [b] });
  });

  it('declines for a holder who runs out of time, and accepts no other action meanwhile', () => {
    const { state, a, b, c } = holders();
    const offering = done(
      run(state, a, { type: 'PLAY_RIGHTS_ISSUE', cardId: RIGHTS, companyId: 'C2', qty: 0 }),
    );
    expect(code(run(offering, c, { type: 'PASS' }))).toBe('WRONG_PHASE');
    expect(code(run(offering, b, { type: 'RIGHTS_OFFER', qty: 0 }))).toBe('NOT_YOUR_TURN');
    expect(code(run(offering, c, { type: 'RIGHTS_OFFER', qty: 11_000 }))).toBe('BAD_QUANTITY');

    const timedOut = applyTimeout(offering, offering.version);
    expect(timedOut.ok && timedOut.events).toEqual([
      { type: 'RIGHTS_DECLINED', playerId: c, companyId: 'C2', timedOut: true },
    ]);
    expect(waitingFor(done(timedOut))?.playerIds).toEqual([b]);
    expect(code(applyTimeout(offering, offering.version - 1))).toBe('STALE_VERSION');
  });

  it('refuses an offer answer while ordinary trading is on', () => {
    const { state, a } = holders();
    expect(code(run(state, a, { type: 'RIGHTS_OFFER', qty: 0 }))).toBe('WRONG_PHASE');
  });
});

describe('legal windfall plays', () => {
  it('lists only the windfalls that can be played now, with their targets', () => {
    const { state: start, a } = setup();
    let state = giveCards(start, a, [LOAN, DEBENTURE, RIGHTS, SUSPEND, 'FX:+:1']);
    state = giveShares(state, a, 'C5', 9_000);
    const legal = getLegalActions(state, a);
    expect(legal.kind === 'TRADE' && legal.windfalls).toEqual([
      { windfall: 'LOAN_STOCK_MATURED', cardId: LOAN },
      { windfall: 'RIGHTS_ISSUE', cardId: RIGHTS, options: [{ companyId: 'C5', maxQty: 4_000 }] },
    ]);
  });
});
