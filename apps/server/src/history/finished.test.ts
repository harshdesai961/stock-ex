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
import { countsForLeaderboard, finishedGameSchema, istWeekStart } from '@stock-ex/shared';
import { describe, expect, it } from 'vitest';
import type { GameSnapshot } from '../game/game-store.js';
import type { Member, RoomState } from '../rooms/room-rules.js';
import { finishedRecord, replayMatches } from './finished.js';
import { inactivityCutoffs } from './maintenance.service.js';

const SEED = '0123456789abcdef0123456789abcdef';
const ACCOUNT = 'm_aaaaaaaaaaaa';
const GUEST = 'm_bbbbbbbbbbbb';
const BOT = 'm_cccccccccccc';
const players = [
  { id: ACCOUNT, seat: 0, name: 'Asha', isBot: false },
  { id: GUEST, seat: 1, name: 'Nick', isBot: false },
  { id: BOT, seat: 2, name: 'Ravi', isBot: true },
];

/** Plays a one-period game to Game Over with Easy choices for everyone. */
function playToEnd(): { state: GameState; log: LogEntry[] } {
  const created = createGame({ ...DEFAULT_SETTINGS, periods: 1 }, players, SEED);
  if (!created.ok) throw new Error(created.error.message);
  let { state } = created;
  const log: LogEntry[] = [];
  const rng = Rng.fromSeed('ab'.repeat(16));
  for (let step = 0; step < 500 && state.phase.kind !== 'GAME_OVER'; step++) {
    const mover = waitingFor(state)?.playerIds[0];
    const action = mover ? chooseAction('easy', projectForPlayer(state, mover), rng) : null;
    if (mover && action) {
      const result = applyAction(state, mover, action, state.version);
      if (!result.ok) throw new Error(result.error.message);
      state = result.state;
      log.push({ kind: 'ACTION', playerId: mover, action });
    } else {
      const result = applyTimeout(state, state.version);
      if (!result.ok) throw new Error(result.error.message);
      state = result.state;
      log.push({ kind: 'TIMEOUT' });
    }
  }
  return { state, log };
}

const member = (memberId: string, seat: number, kind: Member['kind'], identityId: string) =>
  ({
    memberId,
    identityId,
    kind,
    name: 'unused',
    role: 'player',
    seat,
    connected: true,
    sockets: [],
    awaySince: null,
    ...(kind === 'bot' ? { botLevel: 'easy' } : {}),
  }) as Member;

function room(kinds: Member['kind'][]): RoomState {
  const ids = [ACCOUNT, GUEST, BOT];
  return {
    code: 'ABCDE',
    status: 'playing',
    startsAt: null,
    hostMemberId: ACCOUNT,
    settings: {} as RoomState['settings'],
    members: kinds.map((kind, seat) =>
      member(ids.at(seat) ?? '', seat, kind, kind === 'user' ? 'user-1' : `g_${String(seat)}`),
    ),
  };
}

function snapshotOf(state: GameState, log: LogEntry[]): GameSnapshot {
  return {
    gameId: '11111111-1111-4111-8111-111111111111',
    startedAt: 1000,
    state,
    log,
    recent: [],
    clock: { turnMs: 1, decisionMs: 1, botMinMs: 0, botMaxMs: 0 },
    timer: null,
    seats: [],
  };
}

describe('finishedRecord', () => {
  const { state, log } = playToEnd();

  it('keeps an account seat, labels the guest and never stores a nickname', () => {
    const record = finishedRecord(room(['user', 'guest', 'bot']), snapshotOf(state, log), 5000);
    expect(record).not.toBeNull();
    expect(finishedGameSchema.safeParse(record).success).toBe(true);
    expect(record?.seats.map((s) => s.kind)).toEqual(['account', 'guest', 'bot']);
    expect(record?.seats[0]?.userId).toBe('user-1');
    expect(record?.seats[1]?.userId).toBeNull();
    const json = JSON.stringify(record);
    expect(json).not.toContain('Nick');
    expect(json).not.toContain('Asha');
    expect(json).not.toContain('g_1');
    expect(countsForLeaderboard(record?.seats ?? [])).toBe(true);
  });

  it('saves nothing when no account holder had a seat (P1)', () => {
    expect(finishedRecord(room(['guest', 'guest', 'bot']), snapshotOf(state, log), 5000)).toBe(
      null,
    );
  });

  it('replays the log to the recorded results, and refuses an edited one (P6)', () => {
    const record = finishedRecord(room(['user', 'guest', 'bot']), snapshotOf(state, log), 5000);
    if (!record) throw new Error('no record');
    expect(replayMatches(record)).toBe(true);
    const [first] = record.seats;
    if (!first) throw new Error('no seat');
    const edited = {
      ...record,
      seats: [{ ...first, finalCash: first.finalCash + 5000 }, ...record.seats.slice(1)],
    };
    expect(replayMatches(edited)).toBe(false);
    expect(replayMatches({ ...record, log: record.log.slice(0, -1) })).toBe(false);
  });
});

describe('dates', () => {
  it('starts the week on Monday in India, whatever the server clock', () => {
    // Sunday 23:00 IST is still the old week; Monday 00:30 IST is the new one.
    expect(istWeekStart(Date.parse('2026-12-20T17:30:00Z'))).toBe('2026-12-14');
    expect(istWeekStart(Date.parse('2026-12-20T19:00:00Z'))).toBe('2026-12-21');
  });

  it('notices 30 days before three years of inactivity and deletes 30 days after', () => {
    const now = Date.parse('2029-12-31T00:00:00Z');
    const cut = inactivityCutoffs(now);
    expect(cut.noticeBefore.toISOString()).toBe('2027-01-30T00:00:00.000Z');
    expect(cut.deleteNoticedBefore.toISOString()).toBe('2029-12-01T00:00:00.000Z');
  });
});
