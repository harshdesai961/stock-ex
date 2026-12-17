import type { RuleChunkHit } from '@stock-ex/db';
import { describe, expect, it } from 'vitest';
import { createProcessor } from './jobs.js';
import { FakeChat, localEmbedder, scriptedReply } from './model/local.js';
import { turnView } from './testing.js';

const hits: RuleChunkHit[] = [
  { id: 'rules:6.2', title: '6.2 Insolvency', content: 'A company at ₹0 is insolvent.' },
];
const process_ = createProcessor({
  model: new FakeChat(scriptedReply),
  embedder: localEmbedder,
  search: { byVector: () => Promise.resolve(hits), byText: () => Promise.resolve([]) },
});

describe('the job processor', () => {
  it('refuses a payload outside the contract', async () => {
    await expect(process_({ kind: 'bot', view: {} })).rejects.toThrow();
    await expect(process_({ kind: 'rules', question: 'x' })).rejects.toThrow();
    await expect(process_({ kind: 'shell', command: 'ls' })).rejects.toThrow();
  });

  it('answers a rules question and logs no question text', async () => {
    const outcome = await process_({ kind: 'rules', question: 'What happens at a price of zero?' });
    expect(outcome.result).toMatchObject({ mode: 'answer', citations: [{ id: 'rules:6.2' }] });
    expect(JSON.stringify(outcome.log)).not.toContain('zero');
    expect(outcome.log).toMatchObject({ mode: 'answer', questionLength: 32, cited: 'rules:6.2' });
  });

  it('decides a bot move from a redacted view', async () => {
    const outcome = await process_({
      kind: 'bot',
      code: 'ABCDE',
      version: 0,
      persona: 'cautious',
      view: turnView(),
    });
    expect(outcome.result).toMatchObject({ source: 'model', illegal: 0 });
  });

  it('writes headlines', async () => {
    const outcome = await process_({
      kind: 'headlines',
      code: 'ABCDE',
      period: 1,
      movers: [{ companyId: 'C3', from: 40, to: 60 }],
    });
    expect(outcome.result).toMatchObject({ source: 'model', items: [{ companyId: 'C3' }] });
  });
});
