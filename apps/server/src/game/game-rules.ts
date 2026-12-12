import {
  applyAction,
  applyTimeout,
  chooseAction,
  projectForPlayer,
  Rng,
  waitingFor,
  type Action,
  type BotLevel,
  type EngineError,
  type EngineEvent,
  type EngineResult,
  type GameState,
  type LogEntry,
} from '@stock-ex/engine';
import type { GameMoveResult, SocketError } from '@stock-ex/shared';
import type { GameSnapshot, GameTimer } from './game-store.js';

// Game moves, timeouts and bot moves as pure functions, like the room rules: no Redis, no
// sockets, no clock of their own (`now` is passed in). The gateway runs them in the room's queue
// and saves the result with compare-and-set.

/** How many accepted moves are remembered for resends (docs/GAME_SERVER_PLAN.md 4.2). */
export const RECENT_MOVES = 200;

export interface Move {
  actionId: string;
  version: number;
  action: Action;
}

export interface Changed {
  ok: true;
  snapshot: GameSnapshot;
  /** Empty for a resend: nothing changed. */
  events: readonly EngineEvent[];
  fromVersion: number;
  reply: GameMoveResult;
  resend: boolean;
}
export type MoveOutcome = Changed | { ok: false; error: SocketError };

const fail = (code: SocketError['code'], message: string): { ok: false; error: SocketError } => ({
  ok: false,
  error: { code, message },
});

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
 * The wait after `after`, and when it ends (G1): the host's turn time for trading turns, the
 * decision time for everything else. All Chairmen share one window, then all Directors (R3),
 * so a privilege step keeps its deadline while its members decide one by one.
 */
export function nextTimer(
  previous: GameTimer | null,
  before: GameState | null,
  after: GameState,
  snapshot: Pick<GameSnapshot, 'clock'>,
  now: number,
): GameTimer | null {
  const waiting = waitingFor(after);
  if (!waiting) return null;
  const playerIds = [...waiting.playerIds];
  const sameWindow =
    previous?.kind === 'PRIVILEGE' &&
    waiting.kind === 'PRIVILEGE' &&
    before?.phase.kind === 'PRIVILEGES' &&
    after.phase.kind === 'PRIVILEGES' &&
    before.phase.step === after.phase.step &&
    before.period === after.period;
  if (sameWindow) return { ...previous, playerIds };
  const totalMs = waiting.kind === 'TURN' ? snapshot.clock.turnMs : snapshot.clock.decisionMs;
  return { kind: waiting.kind, playerIds, deadline: now + totalMs, totalMs };
}

/** Applies an engine result: new state, the log entry, the next timer. */
function commit(
  snapshot: GameSnapshot,
  result: EngineResult & { ok: true },
  entry: LogEntry,
  now: number,
): GameSnapshot {
  return {
    ...snapshot,
    state: result.state,
    log: [...snapshot.log, entry],
    timer: nextTimer(snapshot.timer, snapshot.state, result.state, snapshot, now),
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
  now: number,
): MoveOutcome {
  if (memberId === null) return fail('forbidden', 'Only seated players can move.');
  const fromVersion = snapshot.state.version;
  const earlier = snapshot.recent.find(
    (r) => r.memberId === memberId && r.actionId === move.actionId,
  );
  if (earlier) {
    const reply = { version: earlier.version };
    return { ok: true, snapshot, events: [], fromVersion, reply, resend: true };
  }
  const result = applyAction(snapshot.state, memberId, move.action, move.version);
  if (!result.ok) return engineFailure(result.error);
  const version = result.state.version;
  const next = commit(
    snapshot,
    result,
    { kind: 'ACTION', playerId: memberId, action: move.action },
    now,
  );
  next.recent = [...snapshot.recent, { memberId, actionId: move.actionId, version }].slice(
    -RECENT_MOVES,
  );
  return {
    ok: true,
    snapshot: next,
    events: result.events,
    fromVersion,
    reply: { version },
    resend: false,
  };
}

/** The timer set for `version` ran out: the engine applies its default (R5). */
export function applyTimer(snapshot: GameSnapshot, version: number, now: number): MoveOutcome {
  const result = applyTimeout(snapshot.state, version);
  if (!result.ok) return engineFailure(result.error);
  return {
    ok: true,
    snapshot: commit(snapshot, result, { kind: 'TIMEOUT' }, now),
    events: result.events,
    fromVersion: snapshot.state.version,
    reply: { version: result.state.version },
    resend: false,
  };
}

/**
 * A bot seat moves, choosing from its own view (never the full state) with its saved generator.
 * The move goes through `applyMove`, so the engine checks it like any player's.
 */
export function botMove(
  snapshot: GameSnapshot,
  memberId: string,
  level: BotLevel,
  now: number,
): MoveOutcome {
  const seat = snapshot.bots.find((b) => b.memberId === memberId);
  if (!seat) return fail('not_found', 'That seat has no bot.');
  const rng = new Rng(seat.rng);
  const action = chooseAction(level, projectForPlayer(snapshot.state, memberId), rng);
  if (!action) return fail('conflict', 'The bot has nothing to do.');
  const bots = snapshot.bots.map((b) => (b === seat ? { memberId, rng: rng.snapshot() } : b));
  const version = snapshot.state.version;
  return applyMove(
    { ...snapshot, bots },
    memberId,
    { actionId: `bot-${version}`, version, action },
    now,
  );
}
