import { applyAction, type Action, type EngineError, type EngineEvent } from '@stock-ex/engine';
import type { GameMoveResult, SocketError } from '@stock-ex/shared';
import type { GameSnapshot } from './game-store.js';

// Game moves as pure functions, like the room rules: no Redis, no sockets, no clock. The
// gateway runs them in the room's queue and saves the result with compare-and-set.

/** How many accepted moves are remembered for resends (docs/GAME_SERVER_PLAN.md 4.2). */
export const RECENT_MOVES = 200;

export interface Move {
  actionId: string;
  version: number;
  action: Action;
}

export type MoveOutcome =
  | {
      ok: true;
      snapshot: GameSnapshot;
      /** Empty for a resend: nothing changed. */
      events: readonly EngineEvent[];
      fromVersion: number;
      reply: GameMoveResult;
      resend: boolean;
    }
  | { ok: false; error: SocketError };

/** Not your turn or not your seat: forbidden. Anything else the game refuses: a conflict. */
export function engineFailure(error: EngineError): { ok: false; error: SocketError } {
  const forbidden = error.code === 'NOT_YOUR_TURN' || error.code === 'UNKNOWN_PLAYER';
  return {
    ok: false,
    error: {
      code: forbidden ? 'forbidden' : 'conflict',
      message: error.message,
      engineCode: error.code,
    },
  };
}

/**
 * One player's move. `memberId` comes from the socket's verified identity and seat (null for
 * anyone not seated); the payload never names a player. A resend of an accepted move (same
 * player, same `actionId`) gets the original reply and changes nothing.
 */
export function applyMove(
  snapshot: GameSnapshot,
  memberId: string | null,
  move: Move,
): MoveOutcome {
  if (memberId === null) {
    return { ok: false, error: { code: 'forbidden', message: 'Only seated players can move.' } };
  }
  const earlier = snapshot.recent.find(
    (r) => r.memberId === memberId && r.actionId === move.actionId,
  );
  const fromVersion = snapshot.state.version;
  if (earlier) {
    return {
      ok: true,
      snapshot,
      events: [],
      fromVersion,
      reply: { version: earlier.version },
      resend: true,
    };
  }
  const result = applyAction(snapshot.state, memberId, move.action, move.version);
  if (!result.ok) return engineFailure(result.error);
  const version = result.state.version;
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      state: result.state,
      log: [...snapshot.log, { kind: 'ACTION', playerId: memberId, action: move.action }],
      recent: [...snapshot.recent, { memberId, actionId: move.actionId, version }].slice(
        -RECENT_MOVES,
      ),
    },
    events: result.events,
    fromVersion,
    reply: { version },
    resend: false,
  };
}
