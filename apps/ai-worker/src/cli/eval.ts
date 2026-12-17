// `pnpm ai:eval [-- --fake] [--max-calls 300] [--coach-games 5]` (spec 9.5): the rules golden
// set (recall@5, citations, "not covered") and the coach's verify rate on simulated games.
// Uses the configured model under a call cap; --fake runs the whole pipeline with no provider.
import { parseArgs } from 'node:util';
import { buildCoachGraph, reviewGame } from '../coach/graph.js';
import { summarise } from '../coach/summary.js';
import { runAiSim, type SimGame } from '../eval/bot-sim.js';
import { GOLDEN } from '../eval/golden.js';
import { evaluateAnswers, evaluateRetrieval } from '../eval/rules-eval.js';
import { embedderFrom } from '../providers.js';
import { answerFromRules } from '../rules/answer.js';
import { retrieve } from '../rules/retrieve.js';
import { cappedModel, database, percent, workerEnv } from './common.js';

const { values } = parseArgs({
  // pnpm passes a literal "--" through to the script.
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    fake: { type: 'boolean', default: false },
    'max-calls': { type: 'string', default: '300' },
    'coach-games': { type: 'string', default: '5' },
  },
});
const env = workerEnv();
const model = cappedModel(env, values.fake, Number(values['max-calls']));
const embedder = embedderFrom(env);
const { search, close } = database(env);

try {
  console.log(`[ai:eval] model ${model.name}, embedder ${embedder.model}`);
  const ask = (q: string) => retrieve(q, search, embedder);
  const retrieval = await evaluateRetrieval(GOLDEN, ask);
  console.log(
    `Rules retrieval: recall@5 ${percent(retrieval.recallAt5)} over ${String(retrieval.questions)} questions (target 90%).`,
  );
  for (const miss of retrieval.misses)
    console.log(`  missed: "${miss.question}" → ${miss.got.join(', ')}`);

  if (model.name !== 'none') {
    const answers = await evaluateAnswers(GOLDEN, async (q) =>
      answerFromRules(q, await ask(q), model),
    );
    console.log(
      `Rules answers: cite a right section ${percent(answers.citationAccuracy)}; "not covered" ${String(answers.notCoveredCorrect)}/${String(answers.notCoveredTotal)}; ${String(answers.modelCalls)} model calls.`,
    );
  } else {
    console.log('Rules answers: skipped (no model configured; try --fake).');
  }

  const games: SimGame[] = [];
  await runAiSim({
    games: Number(values['coach-games']),
    players: 4,
    periods: 3,
    bots: ['hard', 'medium', 'easy', 'medium'],
    model,
    onGame: (game) => games.push(game),
  });
  const coach = buildCoachGraph(model, async (q) => (await ask(q)).slice(0, 2));
  let firstTry = 0;
  let fromModel = 0;
  for (const game of games) {
    const summary = summarise(game.settings, game.players, game.seed, game.log);
    const review = await reviewGame(coach, summary, game.players[0]?.id ?? 'p0');
    if (review.source === 'model') fromModel++;
    if (review.firstTry) firstTry++;
  }
  console.log(
    `Coach: ${String(games.length)} reviews, all checked by verify; ${String(fromModel)} written by the model, ${String(firstTry)} passed on the first try (${percent(games.length ? firstTry / games.length : 0)}).`,
  );
} catch (error) {
  console.error(`[ai:eval] failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
} finally {
  await close();
}
