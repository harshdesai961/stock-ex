// Windfall cards played as a transaction (rules.md section 7): Loan Stock Matured, Debenture and
// Rights Issue. Share Suspended is used only at the end of the period (PR 5).

import { COMPANIES, LOT_SIZE, type CompanyId } from '../config/companies.js';
import type { CardId, WindfallKind } from '../core/deck.js';
import { clockwiseFrom } from '../core/period.js';
import {
  companyOf,
  fail,
  holdingOf,
  ok,
  playerById,
  withCompany,
  withHolding,
  withPlayer,
} from '../core/state.js';
import type {
  EngineError,
  EngineEvent,
  EngineResult,
  GameState,
  PlayerState,
  RightsOffer,
  TradingPhase,
} from '../core/types.js';
import { endTurn } from './trading.js';

export const LOAN_STOCK_AMOUNT = 100_000;
/** Rights Issue shares always cost ₹10 each. */
export const RIGHTS_PRICE = 10;

const roundDown = (shares: number) => Math.floor(shares / LOT_SIZE) * LOT_SIZE;

/** Half the holding, rounded down to whole lots: 13,000 held gives up to 6,000. */
export function rightsEntitlement(holding: number): number {
  return roundDown(holding / 2);
}

/** Most Rights Issue shares a player can take: entitlement, then the bank, then cash at ₹10. */
export function maxRightsTake(
  state: GameState,
  player: PlayerState,
  companyId: CompanyId,
  entitlement: number,
): number {
  const bank = companyOf(state, companyId).bank;
  return Math.min(entitlement, bank, roundDown(Math.floor(player.cash / RIGHTS_PRICE)));
}

/** Companies the player could redeem with a Debenture: insolvent now, and they hold shares. */
export function debentureCompanies(state: GameState, player: PlayerState): CompanyId[] {
  return COMPANIES.filter(
    (c) => companyOf(state, c.id).insolvent && holdingOf(player, c.id) > 0,
  ).map((c) => c.id);
}

/** Companies the player could pick for a Rights Issue: not insolvent, and they hold shares. */
export function rightsCompanies(state: GameState, player: PlayerState): CompanyId[] {
  return COMPANIES.filter(
    (c) => !companyOf(state, c.id).insolvent && holdingOf(player, c.id) > 0,
  ).map((c) => c.id);
}

export function debentureRedeemPrice(state: GameState, companyId: CompanyId): number {
  const company = companyOf(state, companyId);
  if (state.settings.houseRules.debentureRedeemPrice === 'lastNonZero') return company.lastNonZero;
  return company.history[0] ?? company.lastNonZero;
}

/** The card must be in the player's hand and be a windfall of this kind. */
function cardProblem(player: PlayerState, cardId: CardId, kind: WindfallKind): EngineError | null {
  const card = player.hand.find((c) => c.id === cardId);
  if (!card) return { code: 'NO_SUCH_CARD', message: 'That card is not in your hand.' };
  if (card.kind !== 'windfall' || card.windfall !== kind) {
    return { code: 'CARD_NOT_PLAYABLE', message: 'That card cannot be played this way.' };
  }
  return null;
}

const withoutCard = (player: PlayerState, cardId: CardId): PlayerState => ({
  ...player,
  hand: player.hand.filter((c) => c.id !== cardId),
});

const played = (
  player: PlayerState,
  cardId: CardId,
  windfall: WindfallKind,
  companyId: CompanyId | null,
): EngineEvent => ({ type: 'WINDFALL_PLAYED', playerId: player.id, cardId, windfall, companyId });

export function playLoanStock(state: GameState, player: PlayerState, cardId: CardId): EngineResult {
  const problem = cardProblem(player, cardId, 'LOAN_STOCK_MATURED');
  if (problem) return { ok: false, error: problem };
  const paid = { ...withoutCard(player, cardId), cash: player.cash + LOAN_STOCK_AMOUNT };
  return endTurn(withPlayer(state, paid), [
    played(player, cardId, 'LOAN_STOCK_MATURED', null),
    { type: 'LOAN_STOCK_PAID', playerId: player.id, amount: LOAN_STOCK_AMOUNT },
  ]);
}

export function playDebenture(
  state: GameState,
  player: PlayerState,
  cardId: CardId,
  companyId: CompanyId,
): EngineResult {
  const problem = cardProblem(player, cardId, 'DEBENTURE');
  if (problem) return { ok: false, error: problem };
  if (!debentureCompanies(state, player).includes(companyId)) {
    return fail('CARD_NOT_PLAYABLE', 'A Debenture needs an insolvent company you hold shares in.');
  }
  const qty = holdingOf(player, companyId);
  const price = debentureRedeemPrice(state, companyId);
  const total = qty * price;
  const company = companyOf(state, companyId);
  const redeemed = withHolding(
    { ...withoutCard(player, cardId), cash: player.cash + total },
    companyId,
    0,
  );
  const next = withCompany(withPlayer(state, redeemed), companyId, {
    ...company,
    bank: company.bank + qty,
  });
  return endTurn(next, [
    played(player, cardId, 'DEBENTURE', companyId),
    { type: 'DEBENTURE_REDEEMED', playerId: player.id, companyId, qty, price, total },
  ]);
}

/** Sells `qty` Rights Issue shares to the player at ₹10, within entitlement, bank and cash. */
function takeRights(
  state: GameState,
  player: PlayerState,
  companyId: CompanyId,
  qty: number,
  entitlement: number,
): { state: GameState; events: EngineEvent[] } | EngineError {
  if (!Number.isSafeInteger(qty) || qty < 0 || qty % LOT_SIZE !== 0 || qty > entitlement) {
    return {
      code: 'BAD_QUANTITY',
      message: `Take a multiple of 1,000 shares, up to ${entitlement}.`,
    };
  }
  if (qty === 0) return { state, events: [] };
  const company = companyOf(state, companyId);
  if (qty > company.bank) return { code: 'BANK_SHORT', message: 'The bank is short of shares.' };
  const total = qty * RIGHTS_PRICE;
  if (total > player.cash) return { code: 'NOT_ENOUGH_CASH', message: 'Not enough cash.' };
  const buyer = withHolding(
    { ...player, cash: player.cash - total },
    companyId,
    holdingOf(player, companyId) + qty,
  );
  return {
    state: withCompany(withPlayer(state, buyer), companyId, {
      ...company,
      bank: company.bank - qty,
    }),
    events: [
      {
        type: 'RIGHTS_TAKEN',
        playerId: player.id,
        companyId,
        qty,
        price: RIGHTS_PRICE,
        total,
      },
    ],
  };
}

/**
 * Moves the offer round on: skips holders who could take nothing (no cash or no shares left in
 * the bank, so declining is their only answer), offers the next one, or ends the card holder's
 * turn when nobody is left.
 */
function continueOffers(
  state: GameState,
  companyId: CompanyId,
  cardHolderId: string,
  queue: readonly RightsOffer[],
  resume: TradingPhase,
  events: EngineEvent[],
): EngineResult {
  const waiting = queue.filter((offer) => {
    const holder = playerById(state, offer.playerId);
    return holder !== undefined && maxRightsTake(state, holder, companyId, offer.entitlement) > 0;
  });
  const [next] = waiting;
  if (!next) return endTurn({ ...state, phase: resume }, events);
  return ok(
    {
      ...state,
      phase: { kind: 'RIGHTS_ISSUE_OFFERS', companyId, cardHolderId, queue: waiting, resume },
    },
    [
      ...events,
      { type: 'RIGHTS_OFFERED', playerId: next.playerId, companyId, entitlement: next.entitlement },
    ],
  );
}

export function playRightsIssue(
  state: GameState,
  player: PlayerState,
  cardId: CardId,
  companyId: CompanyId,
  qty: number,
): EngineResult {
  const { phase } = state;
  if (phase.kind !== 'TRADING') return fail('WRONG_PHASE', 'Play a Rights Issue on your turn.');
  const problem = cardProblem(player, cardId, 'RIGHTS_ISSUE');
  if (problem) return { ok: false, error: problem };
  if (companyOf(state, companyId).insolvent) {
    return fail('INSOLVENT', 'A Rights Issue cannot be played on an insolvent company.');
  }
  if (holdingOf(player, companyId) === 0) {
    return fail('CARD_NOT_PLAYABLE', 'A Rights Issue needs a company you hold shares in.');
  }

  // Everyone's entitlement comes from holdings at this moment (R7).
  const offers: RightsOffer[] = clockwiseFrom(state.players, player.seat)
    .slice(1)
    .map((p) => ({ playerId: p.id, entitlement: rightsEntitlement(holdingOf(p, companyId)) }))
    .filter((offer) => offer.entitlement > 0);

  const holder = withoutCard(player, cardId);
  const taken = takeRights(
    withPlayer(state, holder),
    holder,
    companyId,
    qty,
    rightsEntitlement(holdingOf(player, companyId)),
  );
  if ('code' in taken) return { ok: false, error: taken };
  // The other holders get their offer whether or not the card holder bought any (R1).
  return continueOffers(taken.state, companyId, player.id, offers, phase, [
    played(player, cardId, 'RIGHTS_ISSUE', companyId),
    ...taken.events,
  ]);
}

/** The holder at the front of the queue takes `qty` shares, or declines with 0. */
export function answerRightsOffer(
  state: GameState,
  player: PlayerState,
  qty: number,
  timedOut: boolean,
): EngineResult {
  const { phase } = state;
  if (phase.kind !== 'RIGHTS_ISSUE_OFFERS')
    return fail('WRONG_PHASE', 'No Rights Issue offer is open.');
  const [offer, ...rest] = phase.queue;
  if (offer?.playerId !== player.id)
    return fail('NOT_YOUR_TURN', 'The offer is not yours to answer.');

  const taken = takeRights(state, player, phase.companyId, qty, offer.entitlement);
  if ('code' in taken) return { ok: false, error: taken };
  const events: EngineEvent[] =
    qty === 0
      ? [{ type: 'RIGHTS_DECLINED', playerId: player.id, companyId: phase.companyId, timedOut }]
      : taken.events;
  return continueOffers(
    taken.state,
    phase.companyId,
    phase.cardHolderId,
    rest,
    phase.resume,
    events,
  );
}
