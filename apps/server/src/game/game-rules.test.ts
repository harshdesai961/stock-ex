import {
  chooseAction,
  createGame,
  projectForPlayer,
  Rng,
  waitingFor,
  type Action,
  type GameState,
} from '@stock-ex/engine';
import { describe, expect, it } from 'vitest';
import { applyMove, RECENT_MOVES, type MoveOutcome } from './game-rules.js';
import type { GameSnapshot } from './game-store.js';

const SEED = '0123456789abcdef0123456789abcdef';
const players = ['m_aaaaaaaaaaaa', 'm_bbbbbbbbbbbb'].map((id, seat) => ({
  id,
  seat,
  name: `P${seat}`,
  isBot: false,
}));

function fresh(): GameSnapshot {
  const created = createGame(
    {
      periods: 1,
      startingCash: 600_000,
      houseRules: {
        currencyMode: 'flat',
        debentureRedeemPrice: 'opening',
        directorMayWithdrawAnyOwnCard: true,
        maxWindfallsPerHand: null,
      },
    },
    players,
    SEED,
  );
  if (!created.ok) throw new Error(created.error.message);
  return { gameId: 'g', state: created.state, log: [], recent: [] };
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
  it('applies a legal move, logs it and remembers its id', () => {
    const snapshot = fresh();
    const { mover, action } = turn(snapshot.state);
    const done = accepted(
      applyMove(snapshot, mover, { actionId: 'move-0001', version: 0, action }),
    );
    expect(done.reply.version).toBe(snapshot.state.version + 1);
    expect(done.fromVersion).toBe(snapshot.state.version);
    expect(done.snapshot.log).toEqual([{ kind: 'ACTION', playerId: mover, action }]);
    expect(done.snapshot.recent).toEqual([
      { memberId: mover, actionId: 'move-0001', version: done.reply.version },
    ]);
    expect(done.resend).toBe(false);
  });

  it('answers a resend with the first reply and changes nothing', () => {
    const { mover, action } = turn(fresh().state);
    const move = { actionId: 'move-0002', version: 0, action };
    const first = accepted(applyMove(fresh(), mover, move));
    const again = accepted(applyMove(first.snapshot, mover, move));
    expect(again).toMatchObject({ resend: true, events: [], reply: first.reply });
    expect(again.snapshot).toBe(first.snapshot);
  });

  it('does not treat another player using the same id as a resend', () => {
    const { mover, other, action } = turn(fresh().state);
    const first = accepted(
      applyMove(fresh(), mover, { actionId: 'same-id-01', version: 0, action }),
    );
    const theirs = applyMove(first.snapshot, other, {
      actionId: 'same-id-01',
      version: first.reply.version,
      action: { type: 'PASS' },
    });
    expect(theirs.ok && theirs.resend).toBe(false);
  });

  it('refuses spectators, the wrong player and stale versions with typed errors', () => {
    const snapshot = fresh();
    const { mover, other, action } = turn(snapshot.state);
    const move = { actionId: 'move-0003', version: 0, action };
    expect(applyMove(snapshot, null, move)).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    expect(applyMove(snapshot, other, move)).toMatchObject({
      ok: false,
      error: { code: 'forbidden', engineCode: 'NOT_YOUR_TURN' },
    });
    expect(applyMove(snapshot, mover, { ...move, version: 7 })).toMatchObject({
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
      applyMove({ ...snapshot, recent }, mover, { actionId: 'move-0004', version: 0, action }),
    );
    expect(done.snapshot.recent).toHaveLength(RECENT_MOVES);
    expect(done.snapshot.recent.at(-1)?.actionId).toBe('move-0004');
    expect(done.snapshot.recent[0]?.actionId).toBe('old-0001');
  });
});
