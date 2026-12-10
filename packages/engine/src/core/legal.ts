// What the server must wait for, and what a player may do now. The UI and bots read these; the
// engine still re-checks every action in applyAction.

import type { CompanyId } from '../config/companies.js';
import { maxBuy, maxSell } from '../rules/trading.js';
import { perCompany, playerById } from './state.js';
import type { GameState, PlayerId } from './types.js';

/** Who the game is waiting on. The server times them and calls applyTimeout when time runs out. */
export type Waiting = { readonly kind: 'TURN'; readonly playerIds: readonly PlayerId[] } | null;

export type LegalActions =
  | { readonly kind: 'NONE' }
  | {
      /** Buy, sell (up to these limits, in lots of 1,000) or pass. 0 means not allowed. */
      readonly kind: 'TRADE';
      readonly maxBuy: Readonly<Record<CompanyId, number>>;
      readonly maxSell: Readonly<Record<CompanyId, number>>;
    };

const NONE: LegalActions = { kind: 'NONE' };

export function waitingFor(state: GameState): Waiting {
  const { phase } = state;
  if (phase.kind !== 'TRADING') return null;
  const player = state.players.find((p) => p.seat === phase.turnSeat);
  return player ? { kind: 'TURN', playerIds: [player.id] } : null;
}

export function getLegalActions(state: GameState, playerId: PlayerId): LegalActions {
  const player = playerById(state, playerId);
  const { phase } = state;
  if (!player || phase.kind !== 'TRADING' || phase.turnSeat !== player.seat) return NONE;
  return {
    kind: 'TRADE',
    maxBuy: perCompany(({ id }) => maxBuy(state, player, id)),
    maxSell: perCompany(({ id }) => maxSell(state, player, id)),
  };
}
