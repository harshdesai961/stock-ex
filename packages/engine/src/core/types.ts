// The engine's state, events and errors. Each later pull request adds its phases, actions and
// events here (docs/ENGINE_PLAN.md section 10).
//
// GameState is secret: it holds every hand, the generator state and the seed. Only
// projectForPlayer (PR 6) may turn it into something a client sees.

import type { CompanyId } from '../config/companies.js';
import type { GameSettings } from '../config/settings.js';
import type { Card, CardId, WindfallKind } from './deck.js';
import type { RngState } from './rng.js';

/** Opaque id the server gives each seat's occupant. */
export type PlayerId = string;

/** What the server passes in for each seated player. */
export interface PlayerSetup {
  readonly id: PlayerId;
  /** Fixed seat, 0 to 5. Seats may have gaps; clockwise means increasing seat number. */
  readonly seat: number;
  readonly name: string;
  readonly isBot: boolean;
}

export interface PlayerState extends PlayerSetup {
  /** Whole rupees. */
  readonly cash: number;
  /** Shares held, always multiples of 1,000. */
  readonly holdings: Readonly<Record<CompanyId, number>>;
  /** This period's cards, private until the reveal. */
  readonly hand: readonly Card[];
}

export interface CompanyState {
  /** Current price in whole rupees; 0 means insolvent. */
  readonly price: number;
  /** Shares the bank still holds. Holdings + bank = 2,00,000 always. */
  readonly bank: number;
  readonly insolvent: boolean;
  /** Opening price, then the price after each settled period. */
  readonly history: readonly number[];
  /** Last price above 0, for the `lastNonZero` Debenture house rule. */
  readonly lastNonZero: number;
}

export interface TradingPhase {
  readonly kind: 'TRADING';
  /** Trading round, 1 to 3. */
  readonly round: number;
  /** Seat whose turn it is. */
  readonly turnSeat: number;
  /** Transactions made so far this period (3 × players ends trading). */
  readonly turnsTaken: number;
}

/**
 * Trading is over and the period waits for end-of-period resolution, which arrives in PR 5 and
 * replaces this phase. Nothing can act in it.
 */
export interface TradingClosedPhase {
  readonly kind: 'TRADING_CLOSED';
}

/** One holder still to answer a Rights Issue offer. */
export interface RightsOffer {
  readonly playerId: PlayerId;
  /** Most new shares this holder may take: half their holding when the card was played (R7). */
  readonly entitlement: number;
}

/**
 * A Rights Issue was played: the other holders answer in turn, clockwise from the card holder.
 * When the queue is empty, trading resumes from `resume` and the card holder's turn ends.
 */
export interface RightsIssueOffersPhase {
  readonly kind: 'RIGHTS_ISSUE_OFFERS';
  readonly companyId: CompanyId;
  readonly cardHolderId: PlayerId;
  /** First entry is the holder deciding now. */
  readonly queue: readonly RightsOffer[];
  readonly resume: TradingPhase;
}

/** Later pull requests add the end-of-period decision phases and GAME_OVER to this union. */
export type Phase = TradingPhase | RightsIssueOffersPhase | TradingClosedPhase;

/** What a player asks to do. The server validates the shape with Zod; the engine checks again. */
export type Action =
  | { readonly type: 'BUY'; readonly companyId: CompanyId; readonly qty: number }
  | { readonly type: 'SELL'; readonly companyId: CompanyId; readonly qty: number }
  | { readonly type: 'PASS' }
  | { readonly type: 'PLAY_LOAN_STOCK'; readonly cardId: CardId }
  | { readonly type: 'PLAY_DEBENTURE'; readonly cardId: CardId; readonly companyId: CompanyId }
  | {
      readonly type: 'PLAY_RIGHTS_ISSUE';
      readonly cardId: CardId;
      readonly companyId: CompanyId;
      /** New shares the card holder takes for themself; 0 is allowed (R1). */
      readonly qty: number;
    }
  /** Answer to a Rights Issue offer: shares to take, 0 to decline. */
  | { readonly type: 'RIGHTS_OFFER'; readonly qty: number };

export interface GameState {
  /** stateVersion: +1 on every accepted change. Actions name the version they target. */
  readonly version: number;
  /** Action sequence number, used for "who reached it first" tie-breaks (R2). */
  readonly seq: number;
  readonly settings: GameSettings;
  /** Secret until Game Over, then shown so players can check the deal. */
  readonly seed: string;
  /** Secret, always. */
  readonly rng: RngState;
  /** 1-based Bargain Period. */
  readonly period: number;
  /** Seat that starts this period's trading. */
  readonly startSeat: number;
  /** Sorted by seat. */
  readonly players: readonly PlayerState[];
  readonly companies: Readonly<Record<CompanyId, CompanyState>>;
  readonly phase: Phase;
}

export type EngineEvent =
  | {
      readonly type: 'GAME_STARTED';
      readonly players: readonly PlayerSetup[];
      readonly settings: GameSettings;
    }
  | {
      readonly type: 'PERIOD_STARTED';
      readonly period: number;
      readonly startSeat: number;
      /** Private: the projection shows each player only their own entry. */
      readonly hands: Readonly<Record<PlayerId, readonly CardId[]>>;
    }
  | {
      readonly type: 'TRADE';
      readonly playerId: PlayerId;
      readonly side: 'BUY' | 'SELL';
      readonly companyId: CompanyId;
      readonly qty: number;
      /** Price per share. */
      readonly price: number;
      /** qty × price, paid or received. */
      readonly total: number;
    }
  | { readonly type: 'PASSED'; readonly playerId: PlayerId; readonly timedOut: boolean }
  | {
      readonly type: 'WINDFALL_PLAYED';
      readonly playerId: PlayerId;
      readonly cardId: CardId;
      readonly windfall: WindfallKind;
      readonly companyId: CompanyId | null;
    }
  | { readonly type: 'LOAN_STOCK_PAID'; readonly playerId: PlayerId; readonly amount: number }
  | {
      readonly type: 'DEBENTURE_REDEEMED';
      readonly playerId: PlayerId;
      readonly companyId: CompanyId;
      readonly qty: number;
      readonly price: number;
      readonly total: number;
    }
  | {
      readonly type: 'RIGHTS_OFFERED';
      readonly playerId: PlayerId;
      readonly companyId: CompanyId;
      readonly entitlement: number;
    }
  | {
      readonly type: 'RIGHTS_TAKEN';
      readonly playerId: PlayerId;
      readonly companyId: CompanyId;
      readonly qty: number;
      readonly price: number;
      readonly total: number;
    }
  | {
      readonly type: 'RIGHTS_DECLINED';
      readonly playerId: PlayerId;
      readonly companyId: CompanyId;
      readonly timedOut: boolean;
    }
  | { readonly type: 'TRADING_CLOSED'; readonly period: number };

export type EngineErrorCode =
  // createGame
  | 'BAD_SETTINGS'
  | 'BAD_PLAYERS'
  | 'BAD_SEED'
  // applyAction and applyTimeout
  | 'STALE_VERSION'
  | 'UNKNOWN_PLAYER'
  | 'WRONG_PHASE'
  | 'NOT_YOUR_TURN'
  | 'BAD_ACTION'
  | 'BAD_QUANTITY'
  | 'INSOLVENT'
  | 'NOT_ENOUGH_CASH'
  | 'BANK_SHORT'
  | 'NOT_ENOUGH_SHARES'
  | 'NO_SUCH_CARD'
  | 'CARD_NOT_PLAYABLE'
  | 'NOTHING_PENDING';

export interface EngineError {
  readonly code: EngineErrorCode;
  readonly message: string;
}

export type EngineResult =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly EngineEvent[] }
  | { readonly ok: false; readonly error: EngineError };
