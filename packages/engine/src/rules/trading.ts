// Trading (rules.md section 5): three rounds, one transaction per player per round, clockwise
// from the period's starting seat. Prices don't move while trading.

import { LOT_SIZE, type CompanyId } from '../config/companies.js';
import { nextSeat } from '../core/period.js';
import {
  companyOf,
  fail,
  holdingOf,
  ok,
  withCompany,
  withHolding,
  withPlayer,
} from '../core/state.js';
import type { EngineEvent, EngineResult, GameState, PlayerState } from '../core/types.js';

export const TRADING_ROUNDS = 3;

const roundDown = (shares: number) => Math.floor(shares / LOT_SIZE) * LOT_SIZE;

/** A quantity is a positive whole multiple of 1,000 shares. */
export function isLot(qty: number): boolean {
  return Number.isSafeInteger(qty) && qty > 0 && qty % LOT_SIZE === 0;
}

/** Most shares the player may buy now: limited by cash and the bank. 0 when buying isn't allowed. */
export function maxBuy(state: GameState, player: PlayerState, companyId: CompanyId): number {
  const company = companyOf(state, companyId);
  if (company.insolvent || company.price <= 0) return 0;
  return Math.min(company.bank, roundDown(Math.floor(player.cash / company.price)));
}

/** Most shares the player may sell now: all they hold, unless the company is insolvent. */
export function maxSell(state: GameState, player: PlayerState, companyId: CompanyId): number {
  return companyOf(state, companyId).insolvent ? 0 : holdingOf(player, companyId);
}

/** Ends the current turn: the next seat clockwise, a new round, or the end of trading. */
export function endTurn(state: GameState, events: EngineEvent[]): EngineResult {
  const { phase } = state;
  if (phase.kind !== 'TRADING') return fail('WRONG_PHASE', 'Nobody is trading.');
  const turnsTaken = phase.turnsTaken + 1;
  if (turnsTaken >= TRADING_ROUNDS * state.players.length) {
    return ok({ ...state, phase: { kind: 'TRADING_CLOSED' } }, [
      ...events,
      { type: 'TRADING_CLOSED', period: state.period },
    ]);
  }
  return ok(
    {
      ...state,
      phase: {
        kind: 'TRADING',
        round: Math.floor(turnsTaken / state.players.length) + 1,
        turnSeat: nextSeat(state.players, phase.turnSeat),
        turnsTaken,
      },
    },
    events,
  );
}

export function buy(
  state: GameState,
  player: PlayerState,
  companyId: CompanyId,
  qty: number,
): EngineResult {
  if (!isLot(qty)) return fail('BAD_QUANTITY', 'Buy a positive multiple of 1,000 shares.');
  const company = companyOf(state, companyId);
  if (company.insolvent) return fail('INSOLVENT', 'This company is insolvent this period.');
  if (qty > company.bank) return fail('BANK_SHORT', 'The bank does not have that many shares.');
  const total = qty * company.price;
  if (total > player.cash) return fail('NOT_ENOUGH_CASH', 'Not enough cash for that many shares.');

  const buyer = withHolding(
    { ...player, cash: player.cash - total },
    companyId,
    holdingOf(player, companyId) + qty,
  );
  const next = withCompany(withPlayer(state, buyer), companyId, {
    ...company,
    bank: company.bank - qty,
  });
  return endTurn(next, [
    {
      type: 'TRADE',
      playerId: player.id,
      side: 'BUY',
      companyId,
      qty,
      price: company.price,
      total,
    },
  ]);
}

export function sell(
  state: GameState,
  player: PlayerState,
  companyId: CompanyId,
  qty: number,
): EngineResult {
  if (!isLot(qty)) return fail('BAD_QUANTITY', 'Sell a positive multiple of 1,000 shares.');
  const company = companyOf(state, companyId);
  if (company.insolvent) return fail('INSOLVENT', 'This company is insolvent this period.');
  const held = holdingOf(player, companyId);
  if (qty > held) return fail('NOT_ENOUGH_SHARES', 'You do not hold that many shares.');
  const total = qty * company.price;

  const seller = withHolding({ ...player, cash: player.cash + total }, companyId, held - qty);
  const next = withCompany(withPlayer(state, seller), companyId, {
    ...company,
    bank: company.bank + qty,
  });
  return endTurn(next, [
    {
      type: 'TRADE',
      playerId: player.id,
      side: 'SELL',
      companyId,
      qty,
      price: company.price,
      total,
    },
  ]);
}

export function pass(state: GameState, player: PlayerState, timedOut: boolean): EngineResult {
  return endTurn(state, [{ type: 'PASSED', playerId: player.id, timedOut }]);
}
