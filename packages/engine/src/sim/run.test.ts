import { describe, expect, it } from 'vitest';
import { runSimulation, type SimOptions } from './run.js';

const OPTIONS: SimOptions = {
  games: 50,
  players: 6,
  periods: 5,
  bots: ['hard', 'medium', 'easy'],
  seed: '5eed0000000000000000000000000000',
};

describe('simulator (the 50-game CI batch)', () => {
  const report = runSimulation(OPTIONS);

  it('finishes every game with no refused bot move', () => {
    expect(report.errors).toEqual([]);
    const seats = Object.values(report.levels).reduce((n, s) => n + s.seats, 0);
    expect(seats).toBe(OPTIONS.games * OPTIONS.players);
  });

  it('has Hard finish ahead of Easy in more than 60% of pairings', () => {
    const { pairs, hardAhead } = report.hardBeatsEasy;
    expect(pairs).toBeGreaterThan(0);
    expect(hardAhead / pairs).toBeGreaterThan(0.6);
  });

  it('gives the same report for the same options', () => {
    expect(runSimulation({ ...OPTIONS, games: 5 })).toEqual(
      runSimulation({ ...OPTIONS, games: 5 }),
    );
  });

  it('works for every table size and a single bot level', () => {
    for (const players of [2, 3, 4, 5]) {
      const small = runSimulation({ ...OPTIONS, games: 5, players, periods: 2, bots: ['easy'] });
      expect(small.errors).toEqual([]);
    }
  });
});
