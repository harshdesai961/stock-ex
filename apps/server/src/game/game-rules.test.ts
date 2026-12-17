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
  aiBotMove,
  applyMove,
  applyTimer,
  botMove,
  nextTimer,
  RECENT_MOVES,
  setControl,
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
    seats: players.map((p) => ({
      memberId: p.id,
      control: p.isBot ? 'bot' : 'human',
      rng: Rng.fromSeed('cd'.repeat(16)).snapshot(),
      idle: 0,
    })),
  };
}

const HUMAN = 'm_aaaaaaaaaaaa';
const BOT = 'm_bbbbbbbbbbbb';
const seatOf = (snapshot: GameSnapshot, id: string) =>
  snapshot.seats.find((s) => s.memberId === id);

/** Lets timers run out until `id` is to move. */
function untilTurnOf(snapshot: GameSnapshot, id: string): GameSnapshot {
  let current = snapshot;
  while (waitingFor(current.state)?.playerIds[0] !== id) {
    const bot = waitingFor(current.state)?.playerIds[0] === BOT;
    current = accepted(
      bot ? botMove(current, BOT, 'easy', NOW) : applyTimer(current, current.state.version, NOW),
    ).snapshot;
  }
  return current;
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
    const { mover, action } = turn(snapshot.state);
    const move = { actionId: 'move-0003', version: 0, action };
    expect(applyMove(snapshot, null, move, NOW)).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    // A person moving on someone else's turn (here, the bot's).
    const botTurn = untilTurnOf(snapshot, BOT);
    const early = {
      actionId: 'move-0005',
      version: botTurn.state.version,
      action: { type: 'PASS' } as const,
    };
    expect(applyMove(botTurn, HUMAN, early, NOW)).toMatchObject({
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
    const snapshot = untilTurnOf(fresh(), BOT);
    const done = accepted(botMove(snapshot, BOT, 'easy', NOW));
    expect(done.snapshot.log.at(-1)).toMatchObject({ kind: 'ACTION', playerId: BOT });
    expect(seatOf(done.snapshot, BOT)?.rng).not.toEqual(seatOf(snapshot, BOT)?.rng);
  });

  it('refuses a seat a person is playing, and a bot that is not being waited on', () => {
    const snapshot = untilTurnOf(fresh(), HUMAN);
    expect(botMove(snapshot, HUMAN, 'easy', NOW)).toMatchObject({ ok: false });
    expect(botMove(snapshot, BOT, 'easy', NOW)).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  });

  it('plays for an away player once their seat is handed over', () => {
    const away = setControl(untilTurnOf(fresh(), HUMAN), HUMAN, 'afk');
    if (!away) throw new Error('no change');
    const done = accepted(botMove(away, HUMAN, 'medium', NOW));
    expect(done.snapshot.log.at(-1)).toMatchObject({ kind: 'ACTION', playerId: HUMAN });
  });
});

describe('aiBotMove', () => {
  it("plays the AI's own move when the engine accepts it", () => {
    const snapshot = untilTurnOf(fresh(), BOT);
    const { outcome, proposed } = aiBotMove(snapshot, BOT, { type: 'PASS' }, NOW);
    expect(proposed).toBe(true);
    expect(accepted(outcome).snapshot.log.at(-1)).toEqual({
      kind: 'ACTION',
      playerId: BOT,
      action: { type: 'PASS' },
    });
    // The generator is the Hard fallback's; an AI move leaves it as it was.
    expect(seatOf(accepted(outcome).snapshot, BOT)?.rng).toEqual(seatOf(snapshot, BOT)?.rng);
  });

  it('plays as Hard when there is no proposal or the engine refuses it', () => {
    const snapshot = untilTurnOf(fresh(), BOT);
    const none = aiBotMove(snapshot, BOT, null, NOW);
    expect(none.proposed).toBe(false);
    expect(accepted(none.outcome).snapshot.log.at(-1)).toMatchObject({ playerId: BOT });
    const greedy = aiBotMove(snapshot, BOT, { type: 'BUY', companyId: 'C1', qty: 199_000 }, NOW);
    expect(greedy.proposed).toBe(false);
    expect(accepted(greedy.outcome).snapshot.state.version).toBe(snapshot.state.version + 1);
  });

  it('never moves for a person', () => {
    const snapshot = untilTurnOf(fresh(), HUMAN);
    expect(aiBotMove(snapshot, HUMAN, { type: 'PASS' }, NOW).outcome).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  });
});

describe('seat control', () => {
  it('hands an idle seat to a bot after 3 timeouts in a row (G4)', () => {
    let snapshot = untilTurnOf(fresh(), HUMAN);
    for (let n = 1; n <= 3; n++) {
      expect(seatOf(snapshot, HUMAN)).toMatchObject({ control: 'human', idle: n - 1 });
      snapshot = accepted(applyTimer(snapshot, snapshot.state.version, NOW)).snapshot;
      snapshot = untilTurnOf(snapshot, n < 3 ? HUMAN : BOT);
    }
    expect(seatOf(snapshot, HUMAN)?.control).toBe('afk');
    expect(seatOf(snapshot, BOT)).toMatchObject({ control: 'bot', idle: 0 });
  });

  it('resets the idle streak when the player moves', () => {
    let snapshot = untilTurnOf(fresh(), HUMAN);
    snapshot = untilTurnOf(
      accepted(applyTimer(snapshot, snapshot.state.version, NOW)).snapshot,
      HUMAN,
    );
    expect(seatOf(snapshot, HUMAN)?.idle).toBe(1);
    const { action } = turn(snapshot.state);
    const move = { actionId: 'move-0009', version: snapshot.state.version, action };
    expect(seatOf(accepted(applyMove(snapshot, HUMAN, move, NOW)).snapshot, HUMAN)?.idle).toBe(0);
  });

  it("refuses the owner's own moves while a bot plays their seat, but answers resends", () => {
    const before = untilTurnOf(fresh(), HUMAN);
    const { action } = turn(before.state);
    const move = { actionId: 'move-0010', version: before.state.version, action };
    const away = setControl(before, HUMAN, 'afk');
    if (!away) throw new Error('no change');
    expect(applyMove(away, HUMAN, move, NOW)).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    const done = accepted(applyMove(before, HUMAN, move, NOW));
    const later = setControl(done.snapshot, HUMAN, 'afk');
    if (!later) throw new Error('no change');
    expect(accepted(applyMove(later, HUMAN, move, NOW)).resend).toBe(true);
  });

  it('gives a seat back to its owner, and changes nothing that is already so', () => {
    const snapshot = fresh();
    expect(setControl(snapshot, HUMAN, 'human')).toBeNull();
    expect(setControl(snapshot, BOT, 'afk')).toBeNull();
    const away = setControl(snapshot, HUMAN, 'afk');
    expect(away && seatOf(away, HUMAN)?.control).toBe('afk');
    const back =
      away &&
      setControl({ ...away, seats: away.seats.map((s) => ({ ...s, idle: 2 })) }, HUMAN, 'human');
    expect(back && seatOf(back, HUMAN)).toMatchObject({ control: 'human', idle: 0 });
  });
});
