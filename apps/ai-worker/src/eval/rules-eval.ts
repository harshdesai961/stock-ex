import type { RuleChunkHit } from '@stock-ex/db';
import type { RulesAnswer } from '@stock-ex/shared';
import type { GoldenQuestion } from './golden.js';

// `pnpm ai:eval` for the rules assistant (spec 9.5): retrieval recall@5 over the golden set,
// and, with a model, whether answers cite a right section and say "not covered" when they should.

export interface RetrievalReport {
  readonly questions: number;
  readonly recallAt5: number;
  readonly misses: readonly { question: string; got: readonly string[] }[];
}

export interface AnswerReport {
  readonly answered: number;
  /** Covered questions whose answer cites at least one expected section. */
  readonly citationAccuracy: number;
  /** Out-of-scope questions answered "not covered". */
  readonly notCoveredCorrect: number;
  readonly notCoveredTotal: number;
  readonly modelCalls: number;
}

export async function evaluateRetrieval(
  golden: readonly GoldenQuestion[],
  search: (question: string) => Promise<RuleChunkHit[]>,
): Promise<RetrievalReport> {
  const scored = golden.filter((g) => g.expect.length > 0);
  const misses: { question: string; got: string[] }[] = [];
  for (const g of scored) {
    const got = (await search(g.question)).slice(0, 5).map((h) => h.id);
    if (!got.some((id) => g.expect.includes(id))) misses.push({ question: g.question, got });
  }
  return {
    questions: scored.length,
    recallAt5: scored.length === 0 ? 0 : (scored.length - misses.length) / scored.length,
    misses,
  };
}

export async function evaluateAnswers(
  golden: readonly GoldenQuestion[],
  answer: (question: string) => Promise<{ answer: RulesAnswer; modelCalls: number }>,
): Promise<AnswerReport> {
  let cite = 0;
  let covered = 0;
  let notCovered = 0;
  let notCoveredTotal = 0;
  let modelCalls = 0;
  for (const g of golden) {
    const result = await answer(g.question);
    modelCalls += result.modelCalls;
    if (g.expect.length === 0) {
      notCoveredTotal++;
      if (result.answer.mode === 'answer' && !result.answer.covered) notCovered++;
    } else {
      covered++;
      if (result.answer.citations.some((c) => g.expect.includes(c.id))) cite++;
    }
  }
  return {
    answered: golden.length,
    citationAccuracy: covered === 0 ? 0 : cite / covered,
    notCoveredCorrect: notCovered,
    notCoveredTotal,
    modelCalls,
  };
}
