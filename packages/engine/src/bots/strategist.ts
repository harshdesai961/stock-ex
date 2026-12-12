// Medium and Hard: expected-value play. Prices move only at settlement, so within a period a
// bot can raise cash first (windfalls, sales) and buy after without losing anything.
//
// Medium trusts its own cards. Hard also counts cards, aims for Chairman and Director, weighs the
// currency cards, and uses Share Suspended against the leader as well as for itself.

import type { CompanyId } from '../config/companies.js';
import { RIGHTS_PRICE } from '../rules/windfalls.js';
import { CHAIRMAN_SHARES, DIRECTOR_SHARES } from '../rules/roles.js';
import type { LegalActions } from '../core/legal.js';
import type { Action } from '../core/types.js';
import type { PlayerView, SeatView } from '../view/types.js';
import {
  COMPANY_IDS,
  currencyNet,
  expectedMovements,
  holding,
  me,
  othersShare,
  price,
  revealedMovements,
  rolesOf,
  typicalWorstCard,
  worstCard,
  worthChange,
} from './analysis.js';

export interface Style {
  /** Card counting, roles, currency and suspensions against the leader. */
  readonly hard: boolean;
}

type Trade = Extract<LegalActions, { kind: 'TRADE' }>;

/**
 * Hard: what being (or becoming) Chairman or Director of a company is worth per share, as the
 * expected rise from withdrawing its most negative card.
 */
function roleBonus(view: PlayerView, self: SeatView, id: CompanyId, canBuy: number): number {
  const hand = self.hand ?? [];
  const mine = holding(self, id);
  const others = view.players.filter((p) => p.id !== self.id).map((p) => holding(p, id));
  const best = Math.max(0, ...others);
  const after = mine + canBuy;
  const ownWorst = -worstCard(hand, id);
  const roles = rolesOf(view, id);
  const chairman = roles.chairmanId === self.id;
  if (chairman || (after >= CHAIRMAN_SHARES && best < CHAIRMAN_SHARES)) {
    return Math.max(ownWorst, typicalWorstCard(id));
  }
  const director = roles.directorId === self.id;
  const canDirect = after >= DIRECTOR_SHARES && best < Math.min(after, CHAIRMAN_SHARES);
  const noChairman = roles.chairmanId === null;
  return noChairman && (director || canDirect) ? ownWorst : 0;
}

/** Hard: the expected percent change in cash from the currency cards (flat mode is ±10%). */
function cashRate(view: PlayerView, self: SeatView): number {
  const expected = currencyNet(self.hand ?? []) * (1 - othersShare(view));
  return view.settings.houseRules.currencyMode === 'scaled'
    ? 0.1 * expected
    : 0.1 * Math.max(-1, Math.min(1, expected));
}

function trade(view: PlayerView, legal: Trade, style: Style): Action {
  const self = me(view);
  const movement = expectedMovements(view, style.hard);
  const maxBuy = new Map(Object.entries(legal.maxBuy));
  const maxSell = new Map(Object.entries(legal.maxSell));
  const rate = style.hard ? cashRate(view, self) : 0;
  /** Expected return per rupee of holding one more share of `id`. */
  const returnOf = (id: CompanyId, canBuy: number) => {
    const now = price(view, id);
    if (now <= 0) return -1;
    const bonus = style.hard ? roleBonus(view, self, id, canBuy) : 0;
    const next = Math.max(0, now + (movement.get(id) ?? 0) + bonus);
    return (next - now) / now;
  };

  // 1. Free cash first: Loan Stock, then Debenture (an insolvent holding at its old price).
  for (const w of legal.windfalls) {
    if (w.windfall === 'LOAN_STOCK_MATURED') return { type: 'PLAY_LOAN_STOCK', cardId: w.cardId };
  }
  for (const w of legal.windfalls) {
    const companyId = w.windfall === 'DEBENTURE' ? w.companies[0] : undefined;
    if (companyId && w.windfall === 'DEBENTURE') {
      return { type: 'PLAY_DEBENTURE', cardId: w.cardId, companyId };
    }
  }

  // 2. Sell the holding expected to do worst, if it trails cash.
  const losers = COMPANY_IDS.filter((id) => (maxSell.get(id) ?? 0) > 0)
    .map((id) => ({ id, r: returnOf(id, 0) }))
    .filter(({ r }) => r < rate)
    .sort((a, b) => a.r - b.r);
  const loser = losers[0];
  if (loser) return { type: 'SELL', companyId: loser.id, qty: maxSell.get(loser.id) ?? 0 };

  // 3. A Rights Issue: new shares at ₹10 are worth their expected price.
  for (const w of legal.windfalls) {
    if (w.windfall !== 'RIGHTS_ISSUE') continue;
    const best = [...w.options]
      .map((o) => {
        const expected = price(view, o.companyId) + (movement.get(o.companyId) ?? 0);
        return { ...o, gain: (expected - RIGHTS_PRICE) * o.maxQty };
      })
      .sort((a, b) => b.gain - a.gain)[0];
    if (best && best.gain > 0 && best.maxQty > 0) {
      return {
        type: 'PLAY_RIGHTS_ISSUE',
        cardId: w.cardId,
        companyId: best.companyId,
        qty: best.maxQty,
      };
    }
  }

  // 4. Buy as much as possible of the best expected return per rupee.
  const winner = COMPANY_IDS.filter((id) => (maxBuy.get(id) ?? 0) > 0)
    .map((id) => ({ id, r: returnOf(id, maxBuy.get(id) ?? 0) }))
    .filter(({ r }) => r > Math.max(0, rate))
    .sort((a, b) => b.r - a.r)[0];
  if (winner) return { type: 'BUY', companyId: winner.id, qty: maxBuy.get(winner.id) ?? 0 };

  return { type: 'PASS' };
}

/** Share Suspended, with every hand revealed: freeze the company that helps most. */
function suspend(view: PlayerView, style: Style): Action {
  const self = me(view);
  const exact = revealedMovements(view);
  const frozen = view.phase.kind === 'SUSPENSIONS' ? view.phase.frozen : [];
  const score = (freeze: CompanyId | null) => {
    const moves = new Map(exact);
    for (const id of [...frozen, ...(freeze ? [freeze] : [])]) moves.set(id, 0);
    const mine = worthChange(view, self, moves);
    if (!style.hard) return mine;
    // Hard plays for placement: its gain against the leading opponent.
    const leader = Math.max(
      ...view.players
        .filter((p) => p.id !== self.id)
        .map((p) => p.netWorth + worthChange(view, p, moves)),
    );
    return self.netWorth + mine - leader;
  };
  const best = COMPANY_IDS.filter((id) => !frozen.includes(id)).reduce<CompanyId | null>(
    (chosen, id) => (score(id) > score(chosen) ? id : chosen),
    null,
  );
  return { type: 'SUSPEND', companyId: best };
}

export function strategistAction(view: PlayerView, style: Style): Action | null {
  const { legal } = view;
  switch (legal.kind) {
    case 'NONE':
      return null;
    case 'TRADE':
      return trade(view, legal, style);
    case 'RIGHTS_OFFER': {
      const movement = expectedMovements(view, style.hard).get(legal.companyId) ?? 0;
      const take = price(view, legal.companyId) + movement > RIGHTS_PRICE;
      return { type: 'RIGHTS_OFFER', qty: take ? legal.maxQty : 0 };
    }
    case 'PRIVILEGES': {
      // Withdraw the most negative option: the bot holds the most shares, so a rise helps it.
      const choice = legal.choices[0];
      if (!choice) return null;
      const hands = view.players.flatMap((p) => p.hand ?? []);
      const valued = choice.cardIds
        .map((cardId) => {
          const card = hands.find((c) => c.id === cardId);
          return { cardId, value: card?.kind === 'price' ? card.value : 0 };
        })
        .sort((a, b) => a.value - b.value)[0];
      const cardId = valued && valued.value < 0 ? valued.cardId : null;
      return { type: 'PRIVILEGE', companyId: choice.companyId, cardId };
    }
    case 'SUSPENSION':
      return suspend(view, style);
  }
}
