import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Rng, shuffle } from './rng.js';

const hexSeed = fc.stringMatching(/^[0-9a-f]{32}$/);

/** sfc32 written a second way, in 64-bit BigInt arithmetic, straight from PractRand's definition. */
function referenceSfc32(seed: string, draws: number): number[] {
  const mask = 0xffff_ffffn;
  const word = (i: number) => BigInt(`0x${seed.slice(i * 8, i * 8 + 8)}`);
  let [a, b, c, d] = [word(0), word(1), word(2), word(3)];
  const out: number[] = [];
  for (let i = 0; i < 16 + draws; i++) {
    const t = (a + b + d) & mask;
    d = (d + 1n) & mask;
    a = b ^ (b >> 9n);
    b = (c + (c << 3n)) & mask;
    c = ((c << 21n) | (c >> 11n)) & mask;
    c = (c + t) & mask;
    if (i >= 16) out.push(Number(t));
  }
  return out;
}

describe('Rng (sfc32)', () => {
  it('matches an independent BigInt implementation for any seed', () => {
    fc.assert(
      fc.property(hexSeed, (seed) => {
        const rng = Rng.fromSeed(seed);
        const ours = Array.from({ length: 40 }, () => rng.nextUint32());
        expect(ours).toEqual(referenceSfc32(seed, 40));
      }),
    );
  });

  it('keeps giving the same numbers for a fixed seed (regression lock)', () => {
    const rng = Rng.fromSeed('0123456789abcdef0123456789abcdef');
    expect([rng.nextUint32(), rng.nextUint32(), rng.nextUint32(), rng.nextUint32()]).toEqual([
      2463861768, 1532363413, 2011479930, 40186546,
    ]);
    expect(shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], Rng.fromSeed('0'.repeat(32)))).toEqual([
      9, 3, 5, 0, 4, 1, 7, 6, 8, 2,
    ]);
  });

  it('resumes exactly from a snapshot', () => {
    const rng = Rng.fromSeed('ffffffffffffffffffffffffffffffff');
    rng.int(1000);
    const resumed = new Rng(rng.snapshot());
    expect(Array.from({ length: 10 }, () => resumed.int(97))).toEqual(
      Array.from({ length: 10 }, () => rng.int(97)),
    );
  });

  it('rejects malformed seeds and bad ranges', () => {
    expect(() => Rng.fromSeed('ABCDEF0123456789abcdef0123456789')).toThrow(RangeError);
    expect(() => Rng.fromSeed('abc')).toThrow(RangeError);
    const rng = Rng.fromSeed('0'.repeat(32));
    expect(() => rng.int(0)).toThrow(RangeError);
    expect(() => rng.int(2.5)).toThrow(RangeError);
  });

  it('draws int(n) evenly (chi-square, 6 buckets, 60,000 draws)', () => {
    const rng = Rng.fromSeed('5eed5eed5eed5eed5eed5eed5eed5eed');
    const draws = Array.from({ length: 60_000 }, () => rng.int(6));
    const counts = [0, 1, 2, 3, 4, 5].map((k) => draws.filter((d) => d === k).length);
    const chiSquare = counts.reduce((sum, n) => sum + (n - 10_000) ** 2 / 10_000, 0);
    // 5 degrees of freedom: 20.5 is the 0.1% critical value.
    expect(chiSquare).toBeLessThan(20.5);
  });
});

describe('shuffle', () => {
  it('returns a permutation and leaves the input alone', () => {
    fc.assert(
      fc.property(hexSeed, fc.array(fc.integer(), { maxLength: 120 }), (seed, items) => {
        const before = [...items];
        const shuffled = shuffle(items, Rng.fromSeed(seed));
        expect(items).toEqual(before);
        expect([...shuffled].sort((a, b) => a - b)).toEqual([...items].sort((a, b) => a - b));
      }),
    );
  });

  it('puts each item in each position about equally often', () => {
    const rng = Rng.fromSeed('0123456789abcdef0123456789abcdef');
    const firsts = Array.from({ length: 40_000 }, () => shuffle([0, 1, 2, 3], rng)[0]);
    const firstCounts = [0, 1, 2, 3].map((k) => firsts.filter((f) => f === k).length);
    for (const n of firstCounts) expect(Math.abs(n - 10_000)).toBeLessThan(500);
  });
});
