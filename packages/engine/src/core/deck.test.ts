import { describe, expect, it } from 'vitest';
import { COMPANIES } from '../config/companies.js';
import { DECK, cardById, type Card } from './deck.js';

const count = (predicate: (card: Card) => boolean) => DECK.filter(predicate).length;

describe('deck (rules.md section 3)', () => {
  it('has exactly 108 cards: 92 price, 8 currency, 8 windfall', () => {
    expect(DECK).toHaveLength(108);
    expect(count((c) => c.kind === 'price')).toBe(92);
    expect(count((c) => c.kind === 'currency')).toBe(8);
    expect(count((c) => c.kind === 'windfall')).toBe(8);
  });

  it('has four +10% and four −10% currency cards', () => {
    expect(count((c) => c.kind === 'currency' && c.up)).toBe(4);
    expect(count((c) => c.kind === 'currency' && !c.up)).toBe(4);
  });

  it('has two of each windfall', () => {
    for (const kind of ['SHARE_SUSPENDED', 'LOAN_STOCK_MATURED', 'DEBENTURE', 'RIGHTS_ISSUE']) {
      expect(count((c) => c.kind === 'windfall' && c.windfall === kind)).toBe(2);
    }
  });

  it("has every company's values twice, summing to zero", () => {
    for (const company of COMPANIES) {
      const values = DECK.flatMap((c) =>
        c.kind === 'price' && c.companyId === company.id ? [c.value] : [],
      );
      expect(values).toHaveLength(company.cardValues.length * 2);
      expect(values.reduce((sum, v) => sum + v, 0)).toBe(0);
      for (const v of company.cardValues) expect(values.filter((x) => x === v)).toHaveLength(2);
    }
  });

  it('gives every card a unique id that finds it again', () => {
    expect(new Set(DECK.map((c) => c.id)).size).toBe(108);
    for (const card of DECK) expect(cardById(card.id)).toBe(card);
    expect(cardById('C9:+5:1')).toBeUndefined();
  });

  it('is frozen, so nothing can change a card', () => {
    expect(Object.isFrozen(DECK)).toBe(true);
    expect(Object.isFrozen(DECK[0])).toBe(true);
  });
});
