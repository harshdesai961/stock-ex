import type { Mover } from '@stock-ex/shared';
import { describe, expect, it } from 'vitest';
import { writeHeadlines } from './commentator.js';
import { FakeChat, scriptedReply } from './model/local.js';
import { NO_MODEL } from './model/types.js';

const movers: Mover[] = [
  { companyId: 'C6', from: 80, to: 110 },
  { companyId: 'C1', from: 20, to: 10 },
];

describe('the market commentator', () => {
  it('uses the model when every mover gets exactly one headline', async () => {
    const model = new FakeChat(scriptedReply);
    const result = await writeHeadlines(2, movers, model);
    expect(result.source).toBe('model');
    expect(result.items.map((h) => h.companyId)).toEqual(['C6', 'C1']);
    // Fictional names and prices only: nothing about the players.
    expect(model.requests[0]?.user).toBe(
      'End of Bargain Period 2. Price changes:\n- C6 "Vidya Infotech": 80 → 110\n- C1 "Sanjeevani Pharma": 20 → 10',
    );
  });

  it('falls back to the templates for a missing, extra or duplicated company', async () => {
    const short = new FakeChat(() => ({ items: [{ companyId: 'C6', text: 'Vidya soars' }] }));
    await expect(writeHeadlines(2, movers, short)).resolves.toMatchObject({ source: 'template' });
    const twice = new FakeChat(() => ({
      items: [
        { companyId: 'C6', text: 'One' },
        { companyId: 'C6', text: 'Two' },
      ],
    }));
    await expect(writeHeadlines(2, movers, twice)).resolves.toMatchObject({ source: 'template' });
  });

  it('falls back to the templates with no model', async () => {
    const result = await writeHeadlines(1, movers, NO_MODEL);
    expect(result.source).toBe('template');
    expect(result.items[0]?.text).toContain('Vidya Infotech');
    expect(result.items[0]?.text).toContain('(+38%)');
  });
});
