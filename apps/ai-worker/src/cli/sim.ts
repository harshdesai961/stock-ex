// `pnpm ai:sim -- --games 20 --bots llm,hard,medium [--players 4] [--periods 5] [--max-calls 500] [--fake]`
// (spec 9.5): AI bots against the heuristic bots, under a hard cap on model calls.
import { parseArgs } from 'node:util';
import { runAiSim, SIM_LEVELS, type SimLevel } from '../eval/bot-sim.js';
import { cappedModel, workerEnv } from './common.js';

const { values } = parseArgs({
  // pnpm passes a literal "--" through to the script.
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    games: { type: 'string', default: '10' },
    players: { type: 'string', default: '4' },
    periods: { type: 'string', default: '5' },
    bots: { type: 'string', default: 'llm,hard,medium' },
    'max-calls': { type: 'string', default: '500' },
    fake: { type: 'boolean', default: false },
  },
});
const bots = values.bots.split(',').map((b) => b.trim()) as SimLevel[];
const unknown = bots.filter((b) => !SIM_LEVELS.includes(b));
if (unknown.length > 0) {
  console.error(`[ai:sim] unknown bot level: ${unknown.join(', ')} (use ${SIM_LEVELS.join(', ')})`);
  process.exit(1);
}
const env = workerEnv();
const model = cappedModel(env, values.fake, Number(values['max-calls']));
const report = await runAiSim({
  games: Number(values.games),
  players: Number(values.players),
  periods: Number(values.periods),
  bots,
  model,
});
console.log(`[ai:sim] model ${model.name}, ${String(report.games)} games`);
for (const [level, row] of Object.entries(report.seats)) {
  console.log(`  ${level.padEnd(6)} ${String(row.wins)}/${String(row.seats)} wins`);
}
console.log(
  `  AI moves ${String(report.llmMoves)}; illegal caught ${String(report.illegalCaught)}; illegal reaching the engine ${String(report.illegalReachedEngine)} (must be 0); fallbacks ${String(report.fallbacks)}; model calls ${String(report.modelCalls)}; latency p50 ${String(report.latencyMs.p50)} ms, p95 ${String(report.latencyMs.p95)} ms`,
);
if (report.illegalReachedEngine > 0) process.exitCode = 1;
