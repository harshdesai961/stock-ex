// The engine's state, events and errors.
//
// GameState is secret: it holds every hand, the generator state and the seed. Only
// projectForPlayer (view/project.ts) may turn it into something a client sees.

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
  /** When each holding reached its current state, for Chairman and Director tie-breaks (R2). */
  readonly since: Readonly<Record<CompanyId, HoldingSince>>;
}

/** Action sequence numbers (GameState.seq); smaller means earlier. */
export interface HoldingSince {
  /** When the holding last changed to its current amount (Director ties). */
  readonly held: number;
  /** When the holding last rose to 1,00,000 or more; null while below (Chairman ties). */
  readonly chairman: number | null;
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

export type Role = 'CHAIRMAN' | 'DIRECTOR';

/** A Chairman or Director who may withdraw one card of a company. */
export interface PrivilegeSlot {
  readonly companyId: CompanyId;
  readonly playerId: PlayerId;
  readonly role: Role;
  /** Cards they may withdraw. A Chairman has exactly one: the most negative card (R6, R11). */
  readonly options: readonly CardId[];
}

/**
 * Hands are revealed and privileges are decided all at once (R3): first every Chairman, then
 * every Director whose company still has no withdrawal.
 */
export interface PrivilegesPhase {
  readonly kind: 'PRIVILEGES';
  readonly step: 'CHAIRMEN' | 'DIRECTORS';
  /** Decisions still to come in this step. */
  readonly pending: readonly PrivilegeSlot[];
  /** Companies that already had a card withdrawn this period. */
  readonly withdrawn: readonly CompanyId[];
}

/** One Share Suspended card still to be used. */
export interface SuspensionSlot {
  readonly playerId: PlayerId;
  readonly cardId: CardId;
}

/** Share Suspended cards are used one at a time, clockwise from the starting player. */
export interface SuspensionsPhase {
  readonly kind: 'SUSPENSIONS';
  /** First entry is the card being decided now. */
  readonly queue: readonly SuspensionSlot[];
  /** Companies frozen so far: their price does not move this period. */
  readonly frozen: readonly CompanyId[];
}

export interface PlayerResult {
  readonly playerId: PlayerId;
  /** 1 is the winner; players tied on net worth and cash share a placement. */
  readonly placement: number;
  readonly cash: number;
  /** Shares held × final price, per company. */
  readonly holdingsValue: Readonly<Record<CompanyId, number>>;
  readonly netWorth: number;
}

export interface GameOverPhase {
  readonly kind: 'GAME_OVER';
  /** Best first. */
  readonly results: readonly PlayerResult[];
}

export type Phase =
  TradingPhase | RightsIssueOffersPhase | PrivilegesPhase | SuspensionsPhase | GameOverPhase;

export interface PriceChange {
  readonly companyId: CompanyId;
  readonly from: number;
  readonly to: number;
  /** Sum of the company's price cards in play after withdrawals. */
  readonly movement: number;
  readonly frozen: boolean;
}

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
  | { readonly type: 'RIGHTS_OFFER'; readonly qty: number }
  /** A Chairman or Director withdraws one of their options, or declines with null. */
  | { readonly type: 'PRIVILEGE'; readonly companyId: CompanyId; readonly cardId: CardId | null }
  /** The Share Suspended card at the front of the queue freezes a company, or null to skip. */
  | { readonly type: 'SUSPEND'; readonly companyId: CompanyId | null };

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
  | { readonly type: 'TRADING_CLOSED'; readonly period: number }
  | {
      readonly type: 'HANDS_REVEALED';
      /** Public from here on: every hand left at the end of trading. */
      readonly hands: Readonly<Record<PlayerId, readonly CardId[]>>;
    }
  | {
      readonly type: 'ROLES_ASSIGNED';
      readonly roles: readonly {
        readonly companyId: CompanyId;
        readonly chairmanId: PlayerId | null;
        readonly directorId: PlayerId | null;
      }[];
    }
  | {
      readonly type: 'CARD_WITHDRAWN';
      readonly companyId: CompanyId;
      readonly playerId: PlayerId;
      readonly role: Role;
      readonly cardId: CardId;
      /** Whose hand the card came from. */
      readonly fromPlayerId: PlayerId;
      readonly timedOut: boolean;
    }
  | {
      readonly type: 'PRIVILEGE_DECLINED';
      readonly companyId: CompanyId;
      readonly playerId: PlayerId;
      readonly role: Role;
      readonly timedOut: boolean;
    }
  | {
      readonly type: 'MOVEMENTS_COMPUTED';
      readonly movements: Readonly<Record<CompanyId, number>>;
    }
  | {
      readonly type: 'SUSPENSION_USED';
      readonly playerId: PlayerId;
      readonly cardId: CardId;
      /** null: the card was not used. */
      readonly companyId: CompanyId | null;
      readonly timedOut: boolean;
    }
  | { readonly type: 'PRICES_SETTLED'; readonly changes: readonly PriceChange[] }
  | {
      readonly type: 'CURRENCY_APPLIED';
      /** +10% cards minus −10% cards across all hands. */
      readonly net: number;
      /** Percent of cash paid (negative) or received (positive); 0 when net is 0. */
      readonly percent: number;
      /** Rupees each player received (positive) or paid (negative). */
      readonly adjustments: Readonly<Record<PlayerId, number>>;
    }
  | {
      readonly type: 'INSOLVENCY_CHANGED';
      readonly companyId: CompanyId;
      readonly insolvent: boolean;
    }
  | {
      readonly type: 'GAME_OVER';
      readonly results: readonly PlayerResult[];
      /** Revealed so players can replay the deals and check them. */
      readonly seed: string;
    };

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
