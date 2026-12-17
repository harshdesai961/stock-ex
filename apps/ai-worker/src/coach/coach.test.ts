import type { RuleChunkHit } from '@stock-ex/db';
import { beforeAll, describe, expect, it } from 'vitest';
import { runAiSim, type SimGame } from '../eval/bot-sim.js';
import { FakeChat, scriptedReply } from '../model/local.js';
import { NO_MODEL } from '../model/types.js';
import { buildCoachGraph, reviewGame } from './graph.js';
import { findMoments } from './moments.js';
import { summarise, type GameSummary } from './summary.js';
import { allowedNumbers, numbersIn, unsupportedNumbers } from './verify.js';

const rule: RuleChunkHit = {
  id: 'rules:6.1',
  title: '6.1 Chairman and Director',
  content: 'A Chairman holds 1,00,000.',
};
const findRules = () => Promise.resolve([rule]);

let game: SimGame;
let summary: GameSummary;

beforeAll(async () => {
  // A real finished game between heuristic bots, so the coach sees a real log.
  await runAiSim({
    games: 1,
    players: 3,
    periods: 3,
    bots: ['hard', 'medium', 'easy'],
    model: NO_MODEL,
    seed: 'coach-test',
    onGame: (g) => (game = g),
  });
  summary = summarise(game.settings, game.players, game.seed, game.log);
});

describe('summarise', () => {
  it('records every period and ends at the final results', () => {
    expect(summary.periods.map((p) => p.period)).toEqual([1, 2, 3]);
    const last = summary.periods.at(-1);
    for (const result of summary.final)
      expect(last?.netWorthEnd[result.playerId]).toBe(result.netWorth);
    expect(summary.trades.length).toBeGreaterThan(0);
    expect(Object.values(summary.labels)).toEqual(['Player 1', 'Player 2', 'Player 3']);
  });

  it('chains periods: each one starts where the last ended', () => {
    for (const [i, period] of summary.periods.entries()) {
      const before = summary.periods[i - 1];
      if (before) expect(period.openPrices).toEqual(before.closePrices);
    }
  });
});

describe('verify', () => {
  it('reads numbers in Indian or Western grouping and with ₹', () => {
    expect(numbersIn('₹1,20,000 and 120,000 and 45 shares, 2.5')).toEqual([
      120000, 120000, 45, 2.5,
    ]);
  });

  it('flags only the numbers the facts do not contain', () => {
    const allowed = allowedNumbers(['You sold 5,000 at ₹40; it closed at ₹55.']);
    expect(unsupportedNumbers('Selling 5,000 at ₹40 cost you: it reached ₹55.', allowed)).toEqual(
      [],
    );
    expect(unsupportedNumbers('You lost ₹75,000.', allowed)).toEqual([75000]);
  });
});

describe('the coach graph', () => {
  it('finds moments whose facts use the summary’s own numbers', () => {
    const moments = findMoments(summary, 'p0');
    expect(moments.length).toBeGreaterThan(0);
    expect(moments.length).toBeLessThanOrEqual(5);
    for (const m of moments) expect(m.facts).toMatch(/period \d/);
  });

  it('accepts a review that keeps to the facts', async () => {
    const review = await reviewGame(
      buildCoachGraph(new FakeChat(scriptedReply), findRules),
      summary,
      'p0',
    );
    expect(review).toMatchObject({ source: 'model', firstTry: true });
    expect(review.moments).toHaveLength(findMoments(summary, 'p0').length);
  });

  it('retries a review with an invented number, then uses the template', async () => {
    const model = new FakeChat(() => ({
      moments: [
        {
          period: 1,
          title: 'Big win',
          text: 'You made ₹9,99,999.',
          tip: 'Do it again.',
          citation: null,
        },
      ],
    }));
    const review = await reviewGame(buildCoachGraph(model, findRules), summary, 'p0');
    expect(model.requests).toHaveLength(2);
    expect(model.requests[1]?.user).toContain('it used numbers not in the facts: 999999');
    expect(review.source).toBe('template');
    expect(review.moments[0]?.citation).toEqual({
      id: 'rules:6.1',
      title: '6.1 Chairman and Director',
    });
  });

  it('refuses a citation it was not given', async () => {
    const model = new FakeChat(() => ({
      moments: [
        {
          period: 1,
          title: 'A moment',
          text: 'Something happened.',
          tip: 'Count cards.',
          citation: 'rules:R99',
        },
      ],
    }));
    const review = await reviewGame(buildCoachGraph(model, findRules), summary, 'p0');
    expect(model.requests[1]?.user).toContain('it cited rules:R99');
    expect(review.source).toBe('template');
  });
});
