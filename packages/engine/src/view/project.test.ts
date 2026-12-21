import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../config/settings.js';
import { createGame } from '../core/create.js';
import { getLegalActions } from '../core/legal.js';
import type { EngineEvent, GameState } from '../core/types.js';
import { playRandomGame, seatedPlayers } from '../testing/random-play.js';
import { handsRevealed, projectEvents, projectForPlayer } from './project.js';

const SEED = '0123456789abcdef0123456789abcdef';

function newGame(): GameState {
  const created = createGame(DEFAULT_SETTINGS, seatedPlayers(4), SEED);
  if (!created.ok) throw new Error(created.error.message);
  return created.state;
}

const seatOf = (state: GameState, viewer: string | null, id: string) => {
  const seat = projectForPlayer(state, viewer).players.find((p) => p.id === id);
  if (!seat) throw new Error(`no seat for ${id}`);
  return seat;
};

describe('projectForPlayer', () => {
  it('shows the viewer their own hand and only card counts for everyone else', () => {
    const state = newGame();
    expect(seatOf(state, 'p0', 'p0').hand).toHaveLength(10);
    expect(seatOf(state, 'p0', 'p1')).toMatchObject({ hand: null, handSize: 10 });
  });

  it('gives a spectator, or an id that is not seated, no hand and no moves', () => {
    const state = newGame();
    for (const viewer of [null, 'stranger']) {
      const view = projectForPlayer(state, viewer);
      expect(view.viewerId).toBeNull();
      expect(view.players.every((p) => p.hand === null)).toBe(true);
      expect(view.legal).toEqual({ kind: 'NONE' });
    }
  });

  it("includes the viewer's legal actions, so a bot needs nothing else", () => {
    const state = newGame();
    for (const p of state.players) {
      expect(projectForPlayer(state, p.id).legal).toEqual(getLegalActions(state, p.id));
    }
  });

  it('shows public company data with roles and net worth at current prices', () => {
    const view = projectForPlayer(newGame(), 'p0');
    expect(view.companies.C1).toMatchObject({ id: 'C1', chairmanId: null, directorId: null });
    expect(view.players[0]?.netWorth).toBe(DEFAULT_SETTINGS.startingCash);
  });

  it('keeps the seed and the generator state out until Game Over, then shows the seed', () => {
    const game = playRandomGame(SEED, 3, 1);
    const start = projectForPlayer(newGame(), 'p0');
    expect(start.seed).toBeNull();
    expect(Object.keys(start)).not.toContain('rng');
    expect(projectForPlayer(game.final, 'p0').seed).toBe(SEED);
  });
});

describe('projectEvents', () => {
  const started: EngineEvent = {
    type: 'PERIOD_STARTED',
    period: 1,
    startSeat: 0,
    hands: { p0: ['C1:+5:1'], p1: ['C2:-5:1'] },
  };
  const trade: EngineEvent = { type: 'PASSED', playerId: 'p0', timedOut: false };

  it("keeps only the viewer's own hand in PERIOD_STARTED", () => {
    expect(projectEvents([started], 'p1')).toEqual([{ ...started, hands: { p1: ['C2:-5:1'] } }]);
    expect(projectEvents([started], null)).toEqual([{ ...started, hands: {} }]);
  });

  it('passes every other event through unchanged', () => {
    expect(projectEvents([trade], null)[0]).toBe(trade);
  });
});

describe('no leaks (random legal play)', () => {
  // Plays 25 random games of 2–6 players and projects every state for every viewer, so the
  // run time depends on the seeds fast-check draws; on CI runners it can pass the default 5 s.
  it('never shows hidden cards, the generator state or an early seed', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[0-9a-f]{32}$/),
        fc.integer({ min: 2, max: 6 }),
        (seed, n) => {
          const game = playRandomGame(seed, n, 2, (state) => {
            const rng = JSON.stringify(state.rng);
            for (const viewer of [null, ...state.players.map((p) => p.id)]) {
              const view = projectForPlayer(state, viewer);
              const json = JSON.stringify(view);
              // Plain JSON: nothing is lost on the way over a socket.
              expect(JSON.parse(json)).toEqual(view);
              expect(json).not.toContain(rng);
              expect(json.includes(state.seed)).toBe(state.phase.kind === 'GAME_OVER');
              if (handsRevealed(state)) continue;
              for (const other of state.players.filter((p) => p.id !== viewer)) {
                for (const card of other.hand) expect(json).not.toContain(`"${card.id}"`);
              }
            }
          });
          for (const viewer of [null, ...game.players.map((p) => p.id)]) {
            for (const event of projectEvents(game.events, viewer)) {
              if (event.type !== 'PERIOD_STARTED') continue;
              expect(Object.keys(event.hands)).toEqual(viewer === null ? [] : [viewer]);
            }
          }
        },
      ),
      { numRuns: 25 },
    );
  }, 30_000);
});
