import {
  chooseAction,
  createGame,
  DEFAULT_SETTINGS,
  projectForPlayer,
  Rng,
  waitingFor,
  type Action,
  type GameState,
} from '@stock-ex/engine';
import { describe, expect, it } from 'vitest';
import {
  applyMove,
  applyTimer,
  botMove,
  nextTimer,
  RECENT_MOVES,
  type MoveOutcome,
} from './game-rules.js';
import type { GameClock, GameSnapshot } from './game-store.js';

const SEED = '0123456789abcdef0123456789abcdef';
const NOW = 1_000_000;
const CLOCK: GameClock = { turnMs: 45_000, decisionMs: 20_000, botMinMs: 1000, botMaxMs: 2500 };
const players = ['m_aaaaaaaaaaaa', 'm_bbbbbbbbbbbb'].map((id, seat) => ({
  id,
  seat,
  name: `P${seat}`,
  isBot: seat === 1,
}));

function fresh(): GameSnapshot {
  const created = createGame({ ...DEFAULT_SETTINGS, periods: 1 }, players, SEED);
  if (!created.ok) throw new Error(created.error.message);
  return {
    gameId: 'g',
    state: created.state,
    log: [],
    recent: [],
    clock: CLOCK,
    timer: nextTimer(null, null, created.state, { clock: CLOCK }, NOW),
    bots: [{ memberId: 'm_bbbbbbbbbbbb', rng: Rng.fromSeed('cd'.repeat(16)).snapshot() }],
  };
}

/** Who must move now, and a legal move for them. */
function turn(state: GameState): { mover: string; other: string; action: Action } {
  const mover = waitingFor(state)?.playerIds[0];
  if (!mover) throw new Error('nobody to move');
  const action = chooseAction('easy', projectForPlayer(state, mover), Rng.fromSeed(SEED));
  if (!action) throw new Error('no legal move');
  const other = players.find((p) => p.id !== mover)?.id ?? '';
  return { mover, other, action };
}

function accepted(outcome: MoveOutcome) {
  if (!outcome.ok) throw new Error(`refused: ${outcome.error.engineCode ?? outcome.error.code}`);
  return outcome;
}

describe('applyMove', () => {
  it('applies a legal move, logs it, remembers its id and sets the next timer', () => {
    const snapshot = fresh();
    const { mover, action } = turn(snapshot.state);
    const done = accepted(
      applyMove(snapshot, mover, { actionId: 'move-0001', version: 0, action }, NOW + 5),
    );
    expect(done.reply.version).toBe(snapshot.state.version + 1);
    expect(done.fromVersion).toBe(snapshot.state.version);
    expect(done.snapshot.log).toEqual([{ kind: 'ACTION', playerId: mover, action }]);
    expect(done.snapshot.recent).toEqual([
      { memberId: mover, actionId: 'move-0001', version: done.reply.version },
    ]);
    expect(done.snapshot.timer).toMatchObject({ kind: 'TURN', deadline: NOW + 5 + 45_000 });
    expect(done.resend).toBe(false);
  });

  it('answers a resend with the first reply and changes nothing', () => {
    const { mover, action } = turn(fresh().state);
    const move = { actionId: 'move-0002', version: 0, action };
    const first = accepted(applyMove(fresh(), mover, move, NOW));
    const again = accepted(applyMove(first.snapshot, mover, move, NOW));
    expect(again).toMatchObject({ resend: true, events: [], reply: first.reply });
    expect(again.snapshot).toBe(first.snapshot);
  });

  it('does not treat another player using the same id as a resend', () => {
    const { mover, other, action } = turn(fresh().state);
    const first = accepted(
      applyMove(fresh(), mover, { actionId: 'same-id-01', version: 0, action }, NOW),
    );
    const theirs = applyMove(
      first.snapshot,
      other,
      { actionId: 'same-id-01', version: first.reply.version, action: { type: 'PASS' } },
      NOW,
    );
    expect(theirs.ok && theirs.resend).toBe(false);
  });

  it('refuses spectators, the wrong player and stale versions with typed errors', () => {
    const snapshot = fresh();
    const { mover, other, action } = turn(snapshot.state);
    const move = { actionId: 'move-0003', version: 0, action };
    expect(applyMove(snapshot, null, move, NOW)).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    expect(applyMove(snapshot, other, move, NOW)).toMatchObject({
      ok: false,
      error: { code: 'forbidden', engineCode: 'NOT_YOUR_TURN' },
    });
    expect(applyMove(snapshot, mover, { ...move, version: 7 }, NOW)).toMatchObject({
      ok: false,
      error: { code: 'conflict', engineCode: 'STALE_VERSION' },
    });
  });

  it(`remembers only the last ${RECENT_MOVES} moves`, () => {
    const snapshot = fresh();
    const recent = Array.from({ length: RECENT_MOVES }, (_, i) => ({
      memberId: 'm_old',
      actionId: `old-${String(i).padStart(4, '0')}`,
      version: 0,
    }));
    const { mover, action } = turn(snapshot.state);
    const done = accepted(
      applyMove({ ...snapshot, recent }, mover, { actionId: 'move-0004', version: 0, action }, NOW),
    );
    expect(done.snapshot.recent).toHaveLength(RECENT_MOVES);
    expect(done.snapshot.recent.at(-1)?.actionId).toBe('move-0004');
    expect(done.snapshot.recent[0]?.actionId).toBe('old-0001');
  });
});

describe('timers', () => {
  it('gives a trading turn the turn time', () => {
    expect(fresh().timer).toMatchObject({ kind: 'TURN', totalMs: 45_000, deadline: NOW + 45_000 });
  });

  it('applies the default when a timer runs out, logs it, and ignores a stale timer', () => {
    const snapshot = fresh();
    const done = accepted(applyTimer(snapshot, snapshot.state.version, NOW + 45_000));
    expect(done.snapshot.log).toEqual([{ kind: 'TIMEOUT' }]);
    expect(done.snapshot.state.version).toBe(snapshot.state.version + 1);
    expect(applyTimer(done.snapshot, snapshot.state.version, NOW)).toMatchObject({
      ok: false,
      error: { engineCode: 'STALE_VERSION' },
    });
  });

  it('gives decisions the decision time, and keeps one window across a privilege step', () => {
    const before = fresh().state;
    const privileges = (pending: number): GameState => ({
      ...before,
      phase: { kind: 'PRIVILEGES', step: 'CHAIRMEN', pending: [], withdrawn: [] },
      version: before.version + pending,
    });
    // waitingFor reads the phase; an empty pending list waits on nobody, so stub one decider.
    const deciding = (state: GameState, ids: string[]): GameState => ({
      ...state,
      phase: {
        kind: 'PRIVILEGES',
        step: 'CHAIRMEN',
        pending: ids.map((playerId) => ({
          playerId,
          companyId: 'C1',
          role: 'CHAIRMAN',
          options: [],
        })),
        withdrawn: [],
      },
    });
    const a = deciding(privileges(1), ['m_aaaaaaaaaaaa', 'm_bbbbbbbbbbbb']);
    const first = nextTimer(null, before, a, { clock: CLOCK }, NOW);
    expect(first).toMatchObject({ kind: 'PRIVILEGE', totalMs: 20_000, deadline: NOW + 20_000 });
    const b = deciding(privileges(2), ['m_bbbbbbbbbbbb']);
    const second = nextTimer(first, a, b, { clock: CLOCK }, NOW + 7_000);
    expect(second).toMatchObject({ deadline: NOW + 20_000, playerIds: ['m_bbbbbbbbbbbb'] });
    const directors: GameState = {
      ...b,
      phase: { ...(b.phase as { kind: 'PRIVILEGES' }), step: 'DIRECTORS' } as GameState['phase'],
    };
    expect(nextTimer(second, b, directors, { clock: CLOCK }, NOW + 9_000)?.deadline).toBe(
      NOW + 29_000,
    );
  });
});

describe('botMove', () => {
  it('moves the bot from its own view and saves its generator', () => {
    let snapshot = fresh();
    // Pass human turns until the bot is to move.
    while (waitingFor(snapshot.state)?.playerIds[0] !== 'm_bbbbbbbbbbbb') {
      snapshot = accepted(applyTimer(snapshot, snapshot.state.version, NOW)).snapshot;
    }
    const done = accepted(botMove(snapshot, 'm_bbbbbbbbbbbb', 'easy', NOW));
    expect(done.snapshot.log.at(-1)).toMatchObject({ kind: 'ACTION', playerId: 'm_bbbbbbbbbbbb' });
    expect(done.snapshot.bots[0]?.rng).not.toEqual(snapshot.bots[0]?.rng);
  });

  it('refuses a seat with no bot, and a bot that is not being waited on', () => {
    const snapshot = fresh();
    expect(botMove(snapshot, 'm_aaaaaaaaaaaa', 'easy', NOW).ok).toBe(false);
    if (waitingFor(snapshot.state)?.playerIds[0] !== 'm_bbbbbbbbbbbb') {
      expect(botMove(snapshot, 'm_bbbbbbbbbbbb', 'easy', NOW).ok).toBe(false);
    }
  });
});
