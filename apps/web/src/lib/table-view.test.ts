import { describe, expect, it } from 'vitest';
import {
  bankIsLow,
  chartPoints,
  compactShares,
  formatClock,
  lastMove,
  nextTraderId,
  shareNotes,
  turnIsUrgent,
  type CompanyView,
} from './table-view';
import { SAMPLE_TABLE } from './table-sample';

describe('shareNotes', () => {
  it('uses the fewest notes, largest first', () => {
    expect(shareNotes(65_000)).toEqual([
      { denomination: 50_000, count: 1 },
      { denomination: 10_000, count: 1 },
      { denomination: 5_000, count: 1 },
    ]);
    expect(shareNotes(1_04_000)).toEqual([
      { denomination: 50_000, count: 2 },
      { denomination: 1_000, count: 4 },
    ]);
    expect(shareNotes(0)).toEqual([]);
  });

  it('refuses quantities that are not whole lots', () => {
    expect(() => shareNotes(1_500)).toThrow();
    expect(() => shareNotes(-1_000)).toThrow();
  });
});

describe('table helpers', () => {
  it('flags the bank under 15% of supply', () => {
    expect(bankIsLow(29_000)).toBe(true);
    expect(bankIsLow(30_000)).toBe(false);
  });

  it('warns for the last ten seconds of a turn', () => {
    expect(turnIsUrgent({ traderId: 'a', secondsLeft: 10, totalSeconds: 45 })).toBe(true);
    expect(turnIsUrgent({ traderId: 'a', secondsLeft: 11, totalSeconds: 45 })).toBe(false);
  });

  it('writes share counts in thousands', () => {
    expect(compactShares(1_05_000)).toBe('105K');
  });

  it('puts zero on the chart floor and the top value at the top', () => {
    const points = chartPoints([20, 40, 0], 100, 50, 5);
    expect(points[1]).toEqual({ x: 50, y: 5 });
    expect(points[2]).toEqual({ x: 95, y: 45 });
  });

  it('reports the last move only after a settlement', () => {
    const fresh: CompanyView = {
      id: 'C1',
      price: 20,
      history: [20],
      bankShares: 200_000,
      chairmanId: null,
      directorId: null,
    };
    expect(lastMove(fresh)).toBeNull();
    expect(lastMove({ ...fresh, price: 25, history: [20, 25] })).toBe(5);
  });
});

describe('sample table', () => {
  it('keeps every share accounted for and every holding in whole lots', () => {
    for (const company of SAMPLE_TABLE.companies) {
      const held = SAMPLE_TABLE.traders.reduce((sum, t) => sum + (t.holdings[company.id] ?? 0), 0);
      expect(held + company.bankShares, company.id).toBe(200_000);
      expect(company.history.at(-1), company.id).toBe(company.price);
    }
  });

  it('gives the viewer ten cards', () => {
    expect(SAMPLE_TABLE.hand).toHaveLength(10);
  });
});

describe('formatClock', () => {
  it('shows minutes and seconds, and hours once past an hour', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(65)).toBe('1:05');
    expect(formatClock(1412)).toBe('23:32');
    expect(formatClock(3725)).toBe('1:02:05');
  });

  it('never shows a negative or fractional time', () => {
    expect(formatClock(-4)).toBe('0:00');
    expect(formatClock(59.9)).toBe('0:59');
  });
});

describe('nextTraderId', () => {
  const traders = SAMPLE_TABLE.traders;
  const clock = (traderId: string) => ({ traderId, secondsLeft: 30, totalSeconds: 45 });

  it('is the next seat, wrapping round to the first', () => {
    const bySeat = [...traders].sort((a, b) => a.seat - b.seat);
    const first = bySeat[0]?.id ?? '';
    const second = bySeat[1]?.id ?? '';
    const last = bySeat.at(-1)?.id ?? '';
    expect(nextTraderId({ traders, turn: clock(first) })).toBe(second);
    expect(nextTraderId({ traders, turn: clock(last) })).toBe(first);
  });

  it('is nobody when no one is on the clock', () => {
    expect(nextTraderId({ traders, turn: null })).toBeNull();
    expect(nextTraderId({ traders, turn: clock('nobody') })).toBeNull();
  });
});
