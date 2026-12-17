import { botViewSchema } from '@stock-ex/shared';
import { describe, expect, it } from 'vitest';
import { FakeChat, scriptedReply } from '../model/local.js';
import { NO_MODEL } from '../model/types.js';
import { MEMBERS, NAMES, turnView } from '../testing.js';
import { buildBotGraph, decideMove, hardMove } from './graph.js';
import { checkProposal } from './legal.js';

describe('the AI bot graph', () => {
  it('plays a legal model proposal and keeps its thought', async () => {
    const view = turnView();
    const model = new FakeChat(() => ({
      action: { type: 'PASS' },
      thought: 'Waiting for a bargain.',
    }));
    const result = await decideMove(buildBotGraph(model), view, 'cautious', 'ABCDE');
    expect(result).toEqual({
      action: { type: 'PASS' },
      thought: 'Waiting for a bargain.',
      source: 'model',
      modelCalls: 1,
      illegal: 0,
    });
  });

  it('retries once with the reason, then falls back to Hard after two illegal proposals', async () => {
    const view = turnView();
    const tooMany = { action: { type: 'BUY', companyId: 'C1', qty: 199_000 }, thought: 'All in.' };
    const model = new FakeChat(() => tooMany);
    const result = await decideMove(buildBotGraph(model), view, 'aggressive', 'ABCDE');
    expect(result?.source).toBe('fallback');
    expect(result?.illegal).toBe(2);
    expect(result?.action).toEqual(hardMove(view, 'ABCDE'));
    expect(model.requests).toHaveLength(2);
    expect(model.requests[1]?.user).toContain('Your last proposal was refused: quantity must be');
  });

  it('falls back at once when there is no model or it times out', async () => {
    const view = turnView();
    const off = await decideMove(buildBotGraph(NO_MODEL), view, 'cautious', 'ABCDE');
    expect(off).toMatchObject({ source: 'fallback', modelCalls: 1 });
    const slow = new FakeChat(() => new Error('timed out'));
    const late = await decideMove(buildBotGraph(slow), view, 'cautious', 'ABCDE');
    expect(late?.source).toBe('fallback');
    expect(slow.requests).toHaveLength(1);
  });

  it('gives the model seat labels only: no names and no member ids', async () => {
    const view = turnView();
    expect(botViewSchema.safeParse(view).success).toBe(true);
    const model = new FakeChat(scriptedReply);
    await decideMove(buildBotGraph(model), view, 'contrarian', 'ABCDE');
    const prompt = JSON.stringify(model.requests);
    for (const name of NAMES) expect(prompt).not.toContain(name);
    for (const id of MEMBERS) expect(prompt).not.toContain(id);
    expect(prompt).toContain('Player ');
  });

  it("checks proposals against the view's legal actions", () => {
    const view = turnView();
    expect(checkProposal(view, { type: 'PASS' })).toBeNull();
    expect(checkProposal(view, { type: 'BUY', companyId: 'C1', qty: 1_500 })).toMatch(
      /multiple of 1000/,
    );
    expect(checkProposal(view, { type: 'RIGHTS_OFFER', qty: 0 })).toMatch(/during trading/);
    expect(
      checkProposal(view, { type: 'PLAY_LOAN_STOCK', cardId: 'WF:LOAN_STOCK_MATURED:9' }),
    ).toMatch(/cannot play/);
  });
});
