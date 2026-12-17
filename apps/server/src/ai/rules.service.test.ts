import { describe, expect, it } from 'vitest';
import { cacheKey } from './rules.service.js';

describe('the rules answer cache key', () => {
  it('ignores case, spacing and closing punctuation, and holds no question text', () => {
    const key = cacheKey('How many cards am I dealt?');
    expect(cacheKey('  how many   CARDS am I dealt ')).toBe(key);
    expect(cacheKey('How many cards am I dealt!?')).toBe(key);
    expect(cacheKey('How many cards are left?')).not.toBe(key);
    expect(key).toMatch(/^stockex:rules:[0-9a-f]{64}$/);
  });
});
