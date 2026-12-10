// What the server must wait for, and what a player may do now. The UI and bots read these; the
// engine still re-checks every action in applyAction.

import type { CompanyId } from '../config/companies.js';
import { maxBuy, maxSell } from '../rules/trading.js';
import {
  debentureCompanies,
  maxRightsTake,
  rightsCompanies,
  rightsEntitlement,
} from '../rules/windfalls.js';
import type { CardId } from './deck.js';
import { holdingOf, perCompany, playerById } from './state.js';
import type { GameState, PlayerId, PlayerState } from './types.js';

/** Who the game is waiting on. The server times them and calls applyTimeout when time runs out. */
export type Waiting = {
  readonly kind: 'TURN' | 'RIGHTS_OFFER';
  readonly playerIds: readonly PlayerId[];
} | null;

/** A windfall the player can play now, with the companies it can target. */
export type PlayableWindfall =
  | { readonly windfall: 'LOAN_STOCK_MATURED'; readonly cardId: CardId }
  | {
      readonly windfall: 'DEBENTURE';
      readonly cardId: CardId;
      readonly companies: readonly CompanyId[];
    }
  | {
      readonly windfall: 'RIGHTS_ISSUE';
      readonly cardId: CardId;
      /** For each company, the most new shares the card holder can take (0 is allowed). */
      readonly options: readonly { readonly companyId: CompanyId; readonly maxQty: number }[];
    };

export type LegalActions =
  | { readonly kind: 'NONE' }
  | {
      /** Buy, sell (up to these limits, in lots of 1,000), play a windfall, or pass. */
      readonly kind: 'TRADE';
      readonly maxBuy: Readonly<Record<CompanyId, number>>;
      readonly maxSell: Readonly<Record<CompanyId, number>>;
      readonly windfalls: readonly PlayableWindfall[];
    }
  | {
      /** Take up to `maxQty` Rights Issue shares at ₹10, or 0 to decline. */
      readonly kind: 'RIGHTS_OFFER';
      readonly companyId: CompanyId;
      readonly maxQty: number;
    };

const NONE: LegalActions = { kind: 'NONE' };

export function waitingFor(state: GameState): Waiting {
  const { phase } = state;
  switch (phase.kind) {
    case 'TRADING': {
      const player = state.players.find((p) => p.seat === phase.turnSeat);
      return player ? { kind: 'TURN', playerIds: [player.id] } : null;
    }
    case 'RIGHTS_ISSUE_OFFERS': {
      const offer = phase.queue[0];
      return offer ? { kind: 'RIGHTS_OFFER', playerIds: [offer.playerId] } : null;
    }
    case 'TRADING_CLOSED':
      return null;
  }
}

function playableWindfalls(state: GameState, player: PlayerState): PlayableWindfall[] {
  const playable: PlayableWindfall[] = [];
  for (const card of player.hand) {
    if (card.kind !== 'windfall') continue;
    if (card.windfall === 'LOAN_STOCK_MATURED') {
      playable.push({ windfall: card.windfall, cardId: card.id });
    } else if (card.windfall === 'DEBENTURE') {
      const companies = debentureCompanies(state, player);
      if (companies.length > 0)
        playable.push({ windfall: card.windfall, cardId: card.id, companies });
    } else if (card.windfall === 'RIGHTS_ISSUE') {
      const options = rightsCompanies(state, player).map((companyId) => ({
        companyId,
        maxQty: maxRightsTake(
          state,
          player,
          companyId,
          rightsEntitlement(holdingOf(player, companyId)),
        ),
      }));
      if (options.length > 0) playable.push({ windfall: card.windfall, cardId: card.id, options });
    }
  }
  return playable;
}

export function getLegalActions(state: GameState, playerId: PlayerId): LegalActions {
  const player = playerById(state, playerId);
  if (!player) return NONE;
  const { phase } = state;
  switch (phase.kind) {
    case 'TRADING':
      if (phase.turnSeat !== player.seat) return NONE;
      return {
        kind: 'TRADE',
        maxBuy: perCompany(({ id }) => maxBuy(state, player, id)),
        maxSell: perCompany(({ id }) => maxSell(state, player, id)),
        windfalls: playableWindfalls(state, player),
      };
    case 'RIGHTS_ISSUE_OFFERS': {
      const offer = phase.queue[0];
      if (offer?.playerId !== player.id) return NONE;
      return {
        kind: 'RIGHTS_OFFER',
        companyId: phase.companyId,
        maxQty: maxRightsTake(state, player, phase.companyId, offer.entitlement),
      };
    }
    case 'TRADING_CLOSED':
      return NONE;
  }
}
