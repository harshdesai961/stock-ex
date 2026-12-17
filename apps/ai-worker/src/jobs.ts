import type { RuleChunkHit } from '@stock-ex/db';
import type { PlayerView } from '@stock-ex/engine';
import {
  aiBotResultSchema,
  aiHeadlinesResultSchema,
  aiJobSchema,
  rulesAnswerSchema,
  searchAnswer,
  type AiJob,
} from '@stock-ex/shared';
import { buildBotGraph, decideMove } from './bot/graph.js';
import { writeHeadlines } from './commentator.js';
import type { ChatModel, Embedder } from './model/types.js';
import { answerFromRules } from './rules/answer.js';
import { retrieve, type RuleSearch } from './rules/retrieve.js';

// One handler for every job on the `ai` queue (docs/AI_PLAN.md A8). The payload is checked
// before use and the result is checked before it goes back, so a bug here can never hand the
// server something outside the contract.

export interface AiDeps {
  readonly model: ChatModel;
  readonly embedder: Embedder;
  readonly search: RuleSearch;
}

export interface JobOutcome {
  readonly kind: AiJob['kind'];
  readonly result: unknown;
  /** Safe to log: no prompt, question or model text. */
  readonly log: Record<string, string | number>;
}

export function createProcessor(deps: AiDeps) {
  const botGraph = buildBotGraph(deps.model);

  return async (data: unknown): Promise<JobOutcome> => {
    const job = aiJobSchema.parse(data);
    switch (job.kind) {
      case 'bot': {
        const result = await decideMove(
          botGraph,
          job.view as unknown as PlayerView,
          job.persona,
          job.code,
        );
        if (!result) throw new Error('the bot has nothing to do');
        return {
          kind: job.kind,
          result: aiBotResultSchema.parse(result),
          log: { source: result.source, modelCalls: result.modelCalls, illegal: result.illegal },
        };
      }
      case 'headlines': {
        const result = await writeHeadlines(job.period, job.movers, deps.model);
        return {
          kind: job.kind,
          result: aiHeadlinesResultSchema.parse(result),
          log: { source: result.source, items: result.items.length },
        };
      }
      case 'rules': {
        const hits: RuleChunkHit[] = await retrieve(job.question, deps.search, deps.embedder);
        const { answer, modelCalls } = await answerFromRules(job.question, hits, deps.model);
        const result = rulesAnswerSchema.parse(
          answer.mode === 'answer' ? answer : searchAnswer(hits),
        );
        return {
          kind: job.kind,
          result,
          // Spec 9.3: length, latency and cited ids only.
          log: {
            mode: result.mode,
            questionLength: job.question.length,
            modelCalls,
            cited: result.citations.map((c) => c.id).join(' '),
          },
        };
      }
    }
  };
}
