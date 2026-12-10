// replay: rebuild a game from its setup and the log of accepted moves.
//
// The engine is deterministic, so the same seed, settings, players and log always give the same
// state and events. The server records every accepted move (in order) and can then rebuild a game
// after a restart, show a replay, or let players check the deals once the seed is revealed.

import type { GameSettings } from './config/settings.js';
import { applyAction, applyTimeout } from './core/apply.js';
import { createGame } from './core/create.js';
import type {
  Action,
  EngineError,
  EngineEvent,
  GameState,
  PlayerId,
  PlayerSetup,
} from './core/types.js';

/** One accepted move: a player's action, or a timer that ran out (R5 defaults). */
export type LogEntry =
  | { readonly kind: 'ACTION'; readonly playerId: PlayerId; readonly action: Action }
  | { readonly kind: 'TIMEOUT' };

export type ReplayResult =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly EngineEvent[] }
  /** `at` is the index of the log entry that was refused; -1 when the setup itself is invalid. */
  | { readonly ok: false; readonly error: EngineError; readonly at: number };

/**
 * Re-runs a game. Each entry is applied to the version it follows, so a log with a move the
 * engine refuses (edited, reordered or from another game) fails at that entry instead of being
 * skipped.
 */
export function replay(
  settings: GameSettings,
  players: readonly PlayerSetup[],
  seed: string,
  log: readonly LogEntry[],
): ReplayResult {
  const created = createGame(settings, players, seed);
  if (!created.ok) return { ok: false, error: created.error, at: -1 };
  let { state } = created;
  const events: EngineEvent[] = [...created.events];
  for (const [at, entry] of log.entries()) {
    const result =
      entry.kind === 'TIMEOUT'
        ? applyTimeout(state, state.version)
        : applyAction(state, entry.playerId, entry.action, state.version);
    if (!result.ok) return { ok: false, error: result.error, at };
    state = result.state;
    events.push(...result.events);
  }
  return { ok: true, state, events };
}
