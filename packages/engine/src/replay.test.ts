import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from './config/settings.js';
import { applyAction } from './core/apply.js';
import { Rng } from './core/rng.js';
import type { Action, GameState } from './core/types.js';
import { replay, type LogEntry } from './replay.js';
import { playRandomGame, seatedPlayers } from './testing/random-play.js';

const SEED = '0123456789abcdef0123456789abcdef';
const seeds = fc.stringMatching(/^[0-9a-f]{32}$/);

describe('replay', () => {
  it('rebuilds the same state and events from the log (random legal play)', () => {
    fc.assert(
      fc.property(
        seeds,
        fc.integer({ min: 2, max: 6 }),
        fc.integer({ min: 1, max: 3 }),
        (seed, n, periods) => {
          const game = playRandomGame(seed, n, periods);
          const replayed = replay(game.settings, game.players, game.seed, game.log);
          expect(replayed).toEqual({ ok: true, state: game.final, events: game.events });
        },
      ),
      { numRuns: 50 },
    );
  });

  it('refuses an invalid setup at entry -1', () => {
    const result = replay(DEFAULT_SETTINGS, seatedPlayers(3), 'not-a-seed', []);
    expect(result).toMatchObject({ ok: false, at: -1, error: { code: 'BAD_SEED' } });
  });

  it('stops at the first entry the engine refuses', () => {
    const game = playRandomGame(SEED, 3, 1);
    const first = game.log.find((e) => e.kind === 'ACTION');
    if (first?.kind !== 'ACTION') throw new Error('no action in the log');
    const wrongPlayer = game.players.find((p) => p.id !== first.playerId)?.id ?? 'p0';
    const index = game.log.indexOf(first);
    const tampered: LogEntry[] = [...game.log];
    tampered.splice(index, 1, { ...first, playerId: wrongPlayer });
    const result = replay(game.settings, game.players, game.seed, tampered);
    expect(result).toMatchObject({ ok: false, at: index });
  });
});

describe('refused moves change nothing (random legal play)', () => {
  const BAD: readonly Action[] = [
    { type: 'BUY', companyId: 'C1', qty: 500 },
    { type: 'SELL', companyId: 'C2', qty: 1_000_000 },
    { type: 'PLAY_LOAN_STOCK', cardId: 'WF:NOPE:1' },
    { type: 'RIGHTS_OFFER', qty: -1_000 },
    { type: 'PRIVILEGE', companyId: 'C3', cardId: 'C3:+99:9' },
  ];

  it('leaves the state exactly as it was', () => {
    fc.assert(
      fc.property(seeds, fc.integer({ min: 2, max: 6 }), (seed, n) => {
        const rng = Rng.fromSeed(seed);
        playRandomGame(seed, n, 1, (state: GameState) => {
          const before = JSON.stringify(state);
          const player = state.players[rng.int(state.players.length)];
          const action = BAD[rng.int(BAD.length)];
          if (!player || !action) throw new Error('unreachable');
          expect(applyAction(state, player.id, action, state.version).ok).toBe(false);
          expect(applyAction(state, player.id, { type: 'PASS' }, state.version - 1)).toMatchObject({
            ok: false,
            error: { code: 'STALE_VERSION' },
          });
          expect(JSON.stringify(state)).toBe(before);
        });
      }),
      { numRuns: 25 },
    );
  });
});
