import {
  applyAction,
  applyTimeout,
  createGame,
  projectEvents,
  projectForPlayer,
  type EngineEvent,
  type GameState,
} from '@stock-ex/engine';
import type { ReplayData } from '@stock-ex/shared';
import { toTableView } from './game-mapper';
import { describeEvent } from './game-tape';
import type { TableView, TapeEntry } from './table-view';

// The replay viewer's model (docs/PERSISTENCE_PLAN.md P7). After Game Over nothing in a game is
// secret, so the browser rebuilds it from the seed and the move log with the engine itself and
// draws any step with the live table's mapper. Pure: tested without React.

export interface Replay {
  /** `states[0]` is the deal; `states[i]` is the table after log entry i - 1. */
  readonly states: readonly GameState[];
  /** The events each step produced. */
  readonly events: readonly (readonly EngineEvent[])[];
}

/** Rebuilds every step of a saved game, or null if the log doesn't replay (it never should). */
export function buildReplay(data: ReplayData): Replay | null {
  const players = data.players.map(({ id, seat, name, isBot }) => ({ id, seat, name, isBot }));
  const created = createGame(data.settings, players, data.seed);
  if (!created.ok) return null;
  const states: GameState[] = [created.state];
  const events: EngineEvent[][] = [[...created.events]];
  let state = created.state;
  for (const entry of data.log) {
    const result =
      entry.kind === 'TIMEOUT'
        ? applyTimeout(state, state.version)
        : applyAction(state, entry.playerId, entry.action, state.version);
    if (!result.ok) return null;
    state = result.state;
    states.push(state);
    events.push([...result.events]);
  }
  return { states, events };
}

/** The tape up to `step`, newest first, and each trader's last move, as `viewer` saw them. */
function tapeUpTo(
  replay: Replay,
  step: number,
  viewer: string | null,
  nameOf: (id: string) => string,
) {
  const tape: TapeEntry[] = [];
  const lastMoves = new Map<string, string>();
  replay.events.slice(0, step + 1).forEach((batch, at) => {
    projectEvents(batch, viewer).forEach((event, i) => {
      describeEvent(event, nameOf).forEach((line, j) => {
        tape.push({
          id: `${String(at)}-${String(i)}-${String(j)}`,
          text: line.text,
          tone: line.tone,
          atSeconds: at,
        });
        if (line.playerId && line.lastMove) lastMoves.set(line.playerId, line.lastMove);
      });
    });
  });
  return { tape: tape.reverse(), lastMoves: Object.fromEntries(lastMoves) };
}

/** The table after `step`, seen from `viewer`'s seat (null: every hand hidden, as a spectator). */
export function tableAt(replay: Replay, step: number, viewer: string | null): TableView {
  const at = Math.max(0, Math.min(step, replay.states.length - 1));
  const state = replay.states.at(at) ?? replay.states.at(0);
  if (!state) throw new Error('empty replay');
  const names = new Map(state.players.map((p) => [p.id, p.name]));
  const { tape, lastMoves } = tapeUpTo(replay, at, viewer, (id) => names.get(id) ?? 'A trader');
  return toTableView({
    code: 'REPLAY',
    message: { view: projectForPlayer(state, viewer), startedAt: null, timer: null, control: {} },
    room: null,
    tape,
    lastMoves,
    serverNow: at * 1000,
    startedAt: 0,
  });
}

/** What happened at `step`, for the caption and the screen reader: its newest tape lines. */
export function captionAt(replay: Replay, step: number, viewer: string | null): string {
  const state = step >= 0 ? replay.states.at(step) : undefined;
  if (!state) return '';
  if (step === 0) return 'The deal: every trader gets their cards.';
  const names = new Map(state.players.map((p) => [p.id, p.name]));
  const lines = projectEvents(replay.events.at(step) ?? [], viewer).flatMap((event) =>
    describeEvent(event, (id) => names.get(id) ?? 'A trader'),
  );
  return lines.map((l) => l.text).join('. ') || 'Nothing visible changed.';
}
