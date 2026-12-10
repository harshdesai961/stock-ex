// What one player (or a spectator) may see of a game. Plain JSON: no classes, functions or
// undefined values, so the same object can go over a socket, into a bot or into a model prompt.

import type { CompanyId } from '../config/companies.js';
import type { GameSettings } from '../config/settings.js';
import type { Card } from '../core/deck.js';
import type { LegalActions, Waiting } from '../core/legal.js';
import type { CompanyState, Phase, PlayerId } from '../core/types.js';

export interface CompanyView extends CompanyState {
  readonly id: CompanyId;
  /** Public: roles follow from holdings, which every player sees. */
  readonly chairmanId: PlayerId | null;
  readonly directorId: PlayerId | null;
}

export interface SeatView {
  readonly id: PlayerId;
  readonly seat: number;
  readonly name: string;
  readonly isBot: boolean;
  readonly cash: number;
  readonly holdings: Readonly<Record<CompanyId, number>>;
  /** Cash plus shares at today's prices. */
  readonly netWorth: number;
  /** Cards in hand; always public. */
  readonly handSize: number;
  /**
   * The cards themselves: the viewer's own hand always, everyone's while hands are revealed
   * (privileges and suspensions). null while hidden from this viewer.
   */
  readonly hand: readonly Card[] | null;
}

export interface PlayerView {
  /** null for a spectator. */
  readonly viewerId: PlayerId | null;
  /** stateVersion: send it back with the next action. */
  readonly version: number;
  readonly settings: GameSettings;
  readonly period: number;
  readonly startSeat: number;
  /** Every field of every phase is public; hands are only named once they are revealed. */
  readonly phase: Phase;
  /** Whose move the game is waiting on. */
  readonly waiting: Waiting;
  readonly companies: Readonly<Record<CompanyId, CompanyView>>;
  /** Sorted by seat. */
  readonly players: readonly SeatView[];
  /** What the viewer may do now; NONE for a spectator or while waiting on others. */
  readonly legal: LegalActions;
  /** Shown only at Game Over, so players can replay the deals and check them. */
  readonly seed: string | null;
}
