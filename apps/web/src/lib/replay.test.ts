import {
  applyAction,
  applyTimeout,
  chooseAction,
  createGame,
  DEFAULT_SETTINGS,
  projectForPlayer,
  Rng,
  waitingFor,
  type GameState,
  type LogEntry,
} from '@stock-ex/engine';
import type { ReplayData } from '@stock-ex/shared';
import { describe, expect, it } from 'vitest';
import { buildReplay, captionAt, tableAt } from './replay';

const SEED = '0123456789abcdef0123456789abcdef';
const players = [
  { id: 'm_aaaaaaaaaaaa', seat: 0, name: 'Asha', isBot: false },
  { id: 'm_bbbbbbbbbbbb', seat: 1, name: 'Guest 2', isBot: false },
  { id: 'm_cccccccccccc', seat: 2, name: 'Ravi', isBot: true },
];
const settings = { ...DEFAULT_SETTINGS, periods: 1 };

/** A one-period game played to the end with Easy choices, as the server would log it. */
function playToEnd(): { state: GameState; log: LogEntry[] } {
  const created = createGame(settings, players, SEED);
  if (!created.ok) throw new Error(created.error.message);
  let { state } = created;
  const log: LogEntry[] = [];
  const rng = Rng.fromSeed('ab'.repeat(16));
  for (let step = 0; step < 500 && state.phase.kind !== 'GAME_OVER'; step++) {
    const mover = waitingFor(state)?.playerIds[0];
    const action = mover ? chooseAction('easy', projectForPlayer(state, mover), rng) : null;
    const result =
      mover && action
        ? applyAction(state, mover, action, state.version)
        : applyTimeout(state, state.version);
    if (!result.ok) throw new Error(result.error.message);
    state = result.state;
    log.push(mover && action ? { kind: 'ACTION', playerId: mover, action } : { kind: 'TIMEOUT' });
  }
  return { state, log };
}

const played = playToEnd();
const data: ReplayData = {
  gameId: '00000000-0000-4000-8000-000000000001',
  replayable: true,
  settings,
  seed: SEED,
  finishedAt: '2026-12-18T10:00:00.000Z',
  players: players.map((p, i) => ({ ...p, you: i === 0 })),
  log: played.log,
};

describe('buildReplay', () => {
  it('rebuilds every step and ends where the game ended', () => {
    const replay = buildReplay(data);
    expect(replay).not.toBeNull();
    expect(replay?.states).toHaveLength(played.log.length + 1);
    expect(replay?.states.at(-1)?.phase).toEqual(played.state.phase);
  });

  it('refuses a log that does not replay', () => {
    const [first] = played.log;
    if (first?.kind !== 'ACTION') throw new Error('expected an action first');
    expect(buildReplay({ ...data, log: [{ ...first, playerId: 'm_zzzzzzzzzzzz' }] })).toBeNull();
  });
});

describe('tableAt', () => {
  const replay = buildReplay(data);
  if (!replay) throw new Error('no replay');

  it('shows only the chosen seat’s cards before the reveal', () => {
    const asha = tableAt(replay, 1, 'm_aaaaaaaaaaaa');
    expect(asha.youId).toBe('m_aaaaaaaaaaaa');
    expect(asha.hand?.length).toBeGreaterThan(0);
    const watcher = tableAt(replay, 1, null);
    expect(watcher.youId).toBeNull();
    expect(watcher.hand).toBeNull();
  });

  it('clamps the step and builds the tape newest first', () => {
    const last = tableAt(replay, 10_000, null);
    expect(last.phase).toBe('GAME_OVER');
    expect(last.tape.length).toBeGreaterThan(1);
    expect(last.tape[0]?.atSeconds).toBeGreaterThanOrEqual(last.tape.at(-1)?.atSeconds ?? 0);
    expect(tableAt(replay, -5, null).phase).toBe(replay.states[0]?.phase.kind);
  });

  it('captions each step in words', () => {
    expect(captionAt(replay, 0, null)).toMatch(/deal/i);
    expect(captionAt(replay, 1, null).length).toBeGreaterThan(0);
    expect(captionAt(replay, -1, null)).toBe('');
  });
});
