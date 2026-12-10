// `pnpm sim -- --players 6 --periods 5 --bots hard,medium,easy --games 1000 [--seed <32 hex>]`
//
// Runs bot-vs-bot games and prints win rates, net worth, prices, windfalls and any engine errors.
// Exits 1 if a bot move was refused or a game failed, so CI can run a small batch.

import { parseArgs } from 'node:util';
import { BOT_LEVELS, type BotLevel } from '../bots/index.js';
import { PLAYERS_MAX, PLAYERS_MIN } from '../core/create.js';
import { SEED_PATTERN } from '../core/rng.js';
import { PERIODS_MAX, PERIODS_MIN } from '../config/settings.js';
import { runSimulation, type SimOptions } from './run.js';

const DEFAULT_SEED = '5eed0000000000000000000000000000';
const inr = new Intl.NumberFormat('en-IN');
const pct = (n: number, of: number) => (of === 0 ? '-' : `${((100 * n) / of).toFixed(1)}%`);

function integer(
  value: string | undefined,
  name: string,
  min: number,
  max: number,
  fallback: number,
) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`--${name} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

function parse(argv: readonly string[]): SimOptions {
  const { values } = parseArgs({
    args: argv.filter((a) => a !== '--'),
    options: {
      games: { type: 'string' },
      players: { type: 'string' },
      periods: { type: 'string' },
      bots: { type: 'string' },
      seed: { type: 'string' },
    },
    strict: true,
  });
  const bots = (values.bots ?? 'hard,medium,easy').split(',').map((b) => b.trim());
  const unknown = bots.filter((b) => !(BOT_LEVELS as readonly string[]).includes(b));
  if (bots.length === 0 || unknown.length > 0) {
    throw new Error(
      `--bots takes a list of ${BOT_LEVELS.join(', ')}; unknown: ${unknown.join(', ')}`,
    );
  }
  const seed = values.seed ?? DEFAULT_SEED;
  if (!SEED_PATTERN.test(seed)) throw new Error('--seed must be 32 lowercase hex characters.');
  return {
    games: integer(values.games, 'games', 1, 100_000, 100),
    players: integer(values.players, 'players', PLAYERS_MIN, PLAYERS_MAX, 6),
    periods: integer(values.periods, 'periods', PERIODS_MIN, PERIODS_MAX, 5),
    bots: bots as BotLevel[],
    seed,
  };
}

function main() {
  const options = parse(process.argv.slice(2));
  const started = performance.now();
  const report = runSimulation(options, (done) => {
    if (done % 100 === 0) process.stderr.write(`  ${done} / ${options.games} games\r`);
  });
  const seconds = ((performance.now() - started) / 1000).toFixed(1);

  console.log(
    `\n${options.games} games, ${options.players} players, ${options.periods} periods, bots ${options.bots.join(',')}, seed ${options.seed} (${seconds}s)\n`,
  );
  console.table(
    Object.fromEntries(
      Object.entries(report.levels).map(([level, s]) => [
        level,
        {
          seats: s.seats,
          'win rate': pct(s.wins, s.seats),
          'avg net worth': inr.format(Math.round(s.totalNetWorth / s.seats)),
          'avg placement': (s.totalPlacement / s.seats).toFixed(2),
        },
      ]),
    ),
  );
  const { pairs, hardAhead } = report.hardBeatsEasy;
  if (pairs > 0) {
    const verdict = hardAhead / pairs > 0.6 ? 'meets' : 'MISSES';
    console.log(
      `Hard ahead of Easy: ${pct(hardAhead, pairs)} of ${pairs} pairs (${verdict} the > 60% target)`,
    );
  }
  console.log('\nFinal prices');
  console.table(
    Object.fromEntries(
      Object.entries(report.finalPrices).map(([id, p]) => [
        id,
        { min: p.min, avg: (p.total / options.games).toFixed(1), max: p.max },
      ]),
    ),
  );
  console.log('Windfalls played:', report.windfallsPlayed);
  console.log('Companies gone insolvent:', report.insolvencies);
  console.log(`Errors: ${report.errors.length}`);
  for (const error of report.errors.slice(0, 20)) console.log(`  ${error}`);
  if (report.errors.length > 0) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
