// The engine's state, events and errors. Each later pull request adds its phases, actions and
// events here (docs/ENGINE_PLAN.md section 10).
//
// GameState is secret: it holds every hand, the generator state and the seed. Only
// projectForPlayer (PR 6) may turn it into something a client sees.

import type { CompanyId } from '../config/companies.js';
import type { GameSettings } from '../config/settings.js';
import type { Card, CardId } from './deck.js';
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

/** Later pull requests add the decision phases and GAME_OVER to this union. */
export type Phase = TradingPhase;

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
    };

export type EngineErrorCode = 'BAD_SETTINGS' | 'BAD_PLAYERS' | 'BAD_SEED';

export interface EngineError {
  readonly code: EngineErrorCode;
  readonly message: string;
}

export type EngineResult =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly EngineEvent[] }
  | { readonly ok: false; readonly error: EngineError };
