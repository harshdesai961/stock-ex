// applyAction and applyTimeout: the only ways a game moves on after createGame.
//
// Both are all-or-nothing: they return a new state and its events, or an error and leave the
// state untouched. Both take the version the caller saw, so a stale click or a timer that fires
// after the player already acted is rejected instead of applied twice.

import { decidePrivilege, decideSuspension, timeOutPrivileges } from '../rules/resolution.js';
import { trackHoldings } from '../rules/roles.js';
import { buy, pass, sell } from '../rules/trading.js';
import {
  answerRightsOffer,
  playDebenture,
  playLoanStock,
  playRightsIssue,
} from '../rules/windfalls.js';
import { waitingFor } from './legal.js';
import { fail, isCompanyId, playerById } from './state.js';
import type { Action, EngineResult, GameState, PlayerId, PlayerState } from './types.js';

const isCardId = (value: unknown) => typeof value === 'string' && value.length > 0;

function isAction(value: unknown): value is Action {
  if (typeof value !== 'object' || value === null) return false;
  const action = value as Record<string, unknown>;
  switch (action.type) {
    case 'BUY':
    case 'SELL':
      return isCompanyId(action.companyId) && typeof action.qty === 'number';
    case 'PASS':
      return true;
    case 'PLAY_LOAN_STOCK':
      return isCardId(action.cardId);
    case 'PLAY_DEBENTURE':
      return isCardId(action.cardId) && isCompanyId(action.companyId);
    case 'PLAY_RIGHTS_ISSUE':
      return (
        isCardId(action.cardId) && isCompanyId(action.companyId) && typeof action.qty === 'number'
      );
    case 'RIGHTS_OFFER':
      return typeof action.qty === 'number';
    case 'PRIVILEGE':
      return isCompanyId(action.companyId) && (action.cardId === null || isCardId(action.cardId));
    case 'SUSPEND':
      return action.companyId === null || isCompanyId(action.companyId);
    default:
      return false;
  }
}

/**
 * An accepted change: one more state version, one more action in the sequence, and every holding
 * the action changed stamped with that sequence number (R2).
 */
function committed(before: GameState, result: EngineResult): EngineResult {
  if (!result.ok) return result;
  const bumped = {
    ...result.state,
    version: result.state.version + 1,
    seq: result.state.seq + 1,
  };
  return { ...result, state: trackHoldings(before, bumped) };
}

function trade(state: GameState, player: PlayerState, action: Action): EngineResult {
  switch (action.type) {
    case 'BUY':
      return buy(state, player, action.companyId, action.qty);
    case 'SELL':
      return sell(state, player, action.companyId, action.qty);
    case 'PASS':
      return pass(state, player, false);
    case 'PLAY_LOAN_STOCK':
      return playLoanStock(state, player, action.cardId);
    case 'PLAY_DEBENTURE':
      return playDebenture(state, player, action.cardId, action.companyId);
    case 'PLAY_RIGHTS_ISSUE':
      return playRightsIssue(state, player, action.cardId, action.companyId, action.qty);
    case 'RIGHTS_OFFER':
    case 'PRIVILEGE':
    case 'SUSPEND':
      return fail('WRONG_PHASE', 'That is not a trading action.');
  }
}

export function applyAction(
  state: GameState,
  playerId: PlayerId,
  action: Action,
  expectedVersion: number,
): EngineResult {
  if (expectedVersion !== state.version) {
    return fail('STALE_VERSION', 'The game has moved on since this action was sent.');
  }
  const player = playerById(state, playerId);
  if (!player) return fail('UNKNOWN_PLAYER', 'This player is not in the game.');
  if (!isAction(action)) return fail('BAD_ACTION', 'Unknown or malformed action.');

  const { phase } = state;
  switch (phase.kind) {
    case 'TRADING':
      if (phase.turnSeat !== player.seat) return fail('NOT_YOUR_TURN', 'It is not your turn.');
      return committed(state, trade(state, player, action));
    case 'RIGHTS_ISSUE_OFFERS':
      if (action.type !== 'RIGHTS_OFFER') {
        return fail('WRONG_PHASE', 'Waiting for answers to a Rights Issue.');
      }
      return committed(state, answerRightsOffer(state, player, action.qty, false));
    case 'PRIVILEGES':
      if (action.type !== 'PRIVILEGE') return fail('WRONG_PHASE', 'Waiting for privileges.');
      return committed(
        state,
        decidePrivilege(state, player, action.companyId, action.cardId, false),
      );
    case 'SUSPENSIONS':
      if (action.type !== 'SUSPEND') return fail('WRONG_PHASE', 'Waiting for Share Suspended.');
      return committed(state, decideSuspension(state, player, action.companyId, false));
    case 'GAME_OVER':
      return fail('WRONG_PHASE', 'The game is over.');
  }
}

/** Applies the default for whoever the game is waiting on (R5). */
export function applyTimeout(state: GameState, expectedVersion: number): EngineResult {
  if (expectedVersion !== state.version) {
    return fail('STALE_VERSION', 'The game has moved on since this timer was set.');
  }
  const waiting = waitingFor(state);
  const playerId = waiting?.playerIds[0];
  const player = playerId === undefined ? undefined : playerById(state, playerId);
  if (!waiting || !player) return fail('NOTHING_PENDING', 'The game is not waiting on anyone.');
  switch (waiting.kind) {
    case 'TURN':
      return committed(state, pass(state, player, true));
    case 'RIGHTS_OFFER':
      return committed(state, answerRightsOffer(state, player, 0, true));
    case 'PRIVILEGE':
      return committed(state, timeOutPrivileges(state));
    case 'SUSPENSION':
      return committed(state, decideSuspension(state, player, null, true));
  }
}
