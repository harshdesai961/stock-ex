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
import {
  IDLE_TIMEOUTS_TO_AFK,
  type GameMoveResult,
  type SeatControl,
  type SocketError,
} from '@stock-ex/shared';
import type { GameSnapshot, GameTimer, Seat } from './game-store.js';

// Game moves, timeouts and bot moves as pure functions, like the room rules: no Redis, no
// sockets, no clock of their own (`now` is passed in). The gateway runs them in the room's queue
// and saves the result with compare-and-set.

/** How many accepted moves are remembered for resends (docs/GAME_SERVER_PLAN.md 4.2). */
export const RECENT_MOVES = 200;

/** A Medium bot plays for a human who is away or idle (G3, G4). */
export const AFK_LEVEL: BotLevel = 'medium';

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
  /** `owner` for a person's own move, which needs their seat back from any stand-in bot. */
  by: 'owner' | 'bot' = 'owner',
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
  const seat = snapshot.seats.find((s) => s.memberId === memberId);
  if (by === 'owner' && seat?.control !== 'human') {
    return fail('forbidden', 'A bot is playing your seat. Take back control first.');
  }
  const result = applyAction(snapshot.state, memberId, move.action, move.version);
  if (!result.ok) return engineFailure(result.error);
  const version = result.state.version;
  const seats = snapshot.seats.map((s) => (s.memberId === memberId ? { ...s, idle: 0 } : s));
  const next = commit(
    snapshot,
    result,
    { kind: 'ACTION', playerId: memberId, action: move.action },
    now,
  );
  next.seats = seats;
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

/**
 * The timer set for `version` ran out: the engine applies its default (R5). Each human it
 * timed out adds to their idle streak; after IDLE_TIMEOUTS_TO_AFK in a row a bot takes over (G4).
 */
export function applyTimer(snapshot: GameSnapshot, version: number, now: number): MoveOutcome {
  const timedOut = new Set(waitingFor(snapshot.state)?.playerIds ?? []);
  const result = applyTimeout(snapshot.state, version);
  if (!result.ok) return engineFailure(result.error);
  const seats = snapshot.seats.map((s): Seat => {
    if (s.control !== 'human' || !timedOut.has(s.memberId)) return s;
    const idle = s.idle + 1;
    return { ...s, idle, control: idle >= IDLE_TIMEOUTS_TO_AFK ? 'afk' : 'human' };
  });
  return {
    ok: true,
    snapshot: { ...commit(snapshot, result, { kind: 'TIMEOUT' }, now), seats },
    events: result.events,
    fromVersion: snapshot.state.version,
    reply: { version: result.state.version },
    resend: false,
  };
}

/**
 * A bot (or a bot standing in for an away player) moves, choosing from the seat's own view
 * (never the full state) with its saved generator. The move goes through `applyMove`, so the
 * engine checks it like any player's.
 */
export function botMove(
  snapshot: GameSnapshot,
  memberId: string,
  level: BotLevel,
  now: number,
): MoveOutcome {
  const seat = snapshot.seats.find((s) => s.memberId === memberId);
  if (seat?.control !== 'bot' && seat?.control !== 'afk') {
    return fail('conflict', 'A person is playing that seat.');
  }
  const rng = new Rng(seat.rng);
  const action = chooseAction(level, projectForPlayer(snapshot.state, memberId), rng);
  if (!action) return fail('conflict', 'The bot has nothing to do.');
  const seats = snapshot.seats.map((s) => (s === seat ? { ...s, rng: rng.snapshot() } : s));
  const version = snapshot.state.version;
  return applyMove(
    { ...snapshot, seats },
    memberId,
    { actionId: `bot-${version}`, version, action },
    now,
    'bot',
  );
}

/**
 * An AI bot's turn (docs/AI_PLAN.md A9). The worker's proposal goes through `applyMove`, so the
 * engine checks it like any player's move; with no proposal, or one the engine refuses, the
 * Hard bot moves instead. `proposed` says whether the AI's own move was played.
 */
export function aiBotMove(
  snapshot: GameSnapshot,
  memberId: string,
  action: Action | null,
  now: number,
): { outcome: MoveOutcome; proposed: boolean } {
  const seat = snapshot.seats.find((s) => s.memberId === memberId);
  if (seat?.control !== 'bot') {
    return { outcome: fail('conflict', 'A person is playing that seat.'), proposed: false };
  }
  if (action) {
    const version = snapshot.state.version;
    const move = { actionId: `bot-${version}`, version, action };
    const outcome = applyMove(snapshot, memberId, move, now, 'bot');
    if (outcome.ok) return { outcome, proposed: true };
  }
  return { outcome: botMove(snapshot, memberId, 'hard', now), proposed: false };
}

/**
 * Hands a seat between its owner and a stand-in bot: `afk` when they leave, stay away past the
 * grace period, or idle out; `human` when they take back control (idle streak reset). Returns
 * null when there's nothing to change (not that seat's state, or a bot member's seat).
 */
export function setControl(
  snapshot: GameSnapshot,
  memberId: string,
  control: Exclude<SeatControl, 'bot'>,
): GameSnapshot | null {
  const seat = snapshot.seats.find((s) => s.memberId === memberId);
  const from = control === 'afk' ? 'human' : 'afk';
  if (seat?.control !== from) return null;
  return {
    ...snapshot,
    seats: snapshot.seats.map((s) => (s === seat ? { ...s, control, idle: 0 } : s)),
  };
}
