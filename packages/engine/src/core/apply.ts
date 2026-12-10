// applyAction and applyTimeout: the only ways a game moves on after createGame.
//
// Both are all-or-nothing: they return a new state and its events, or an error and leave the
// state untouched. Both take the version the caller saw, so a stale click or a timer that fires
// after the player already acted is rejected instead of applied twice.

import { buy, pass, sell } from '../rules/trading.js';
import { waitingFor } from './legal.js';
import { fail, isCompanyId, playerById } from './state.js';
import type { Action, EngineResult, GameState, PlayerId } from './types.js';

function isAction(value: unknown): value is Action {
  if (typeof value !== 'object' || value === null) return false;
  const action = value as Record<string, unknown>;
  switch (action.type) {
    case 'BUY':
    case 'SELL':
      return isCompanyId(action.companyId) && typeof action.qty === 'number';
    case 'PASS':
      return true;
    default:
      return false;
  }
}

/** An accepted change: one more state version and one more action in the sequence. */
function committed(result: EngineResult): EngineResult {
  if (!result.ok) return result;
  return {
    ...result,
    state: { ...result.state, version: result.state.version + 1, seq: result.state.seq + 1 },
  };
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
  if (phase.kind !== 'TRADING') return fail('WRONG_PHASE', 'Trading is closed.');
  if (phase.turnSeat !== player.seat) return fail('NOT_YOUR_TURN', 'It is not your turn.');

  switch (action.type) {
    case 'BUY':
      return committed(buy(state, player, action.companyId, action.qty));
    case 'SELL':
      return committed(sell(state, player, action.companyId, action.qty));
    case 'PASS':
      return committed(pass(state, player, false));
  }
}

/** Applies the default for whoever the game is waiting on (R5): a trading turn passes. */
export function applyTimeout(state: GameState, expectedVersion: number): EngineResult {
  if (expectedVersion !== state.version) {
    return fail('STALE_VERSION', 'The game has moved on since this timer was set.');
  }
  const waiting = waitingFor(state);
  const playerId = waiting?.playerIds[0];
  const player = playerId === undefined ? undefined : playerById(state, playerId);
  if (!player) return fail('NOTHING_PENDING', 'The game is not waiting on anyone.');
  return committed(pass(state, player, true));
}
