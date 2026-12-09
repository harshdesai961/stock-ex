// The game's seeded random generator: sfc32 (Chris Doty-Humphrey's Small Fast Counting generator,
// 128-bit state, passes PractRand). The server supplies the seed; the engine never makes one.
//
// GameState stores only an immutable snapshot (`RngState`). Engine code rebuilds an `Rng` from it,
// draws, and stores `rng.snapshot()` in the next state, so the public API stays pure.

/** A seed is 128 bits written as 32 lowercase hex characters (the server makes it with node:crypto). */
export const SEED_PATTERN = /^[0-9a-f]{32}$/;

export interface RngState {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
}

const TWO_POW_32 = 0x1_0000_0000;
/** Outputs thrown away after seeding, so similar seeds don't give similar early draws. */
const WARM_UP = 16;

export class Rng {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(state: RngState) {
    this.a = state.a | 0;
    this.b = state.b | 0;
    this.c = state.c | 0;
    this.d = state.d | 0;
  }

  /** Builds the generator for a new game. Throws on a malformed seed; callers validate first. */
  static fromSeed(seed: string): Rng {
    if (!SEED_PATTERN.test(seed)) throw new RangeError('A seed is 32 lowercase hex characters.');
    const word = (i: number) => Number.parseInt(seed.slice(i * 8, i * 8 + 8), 16);
    const rng = new Rng({ a: word(0), b: word(1), c: word(2), d: word(3) });
    for (let i = 0; i < WARM_UP; i++) rng.nextUint32();
    return rng;
  }

  snapshot(): RngState {
    return { a: this.a, b: this.b, c: this.c, d: this.d };
  }

  /** The next 32-bit output, as an integer in [0, 2^32). */
  nextUint32(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return t >>> 0;
  }

  /** A uniform integer in [0, n), without modulo bias (values in the uneven tail are redrawn). */
  int(n: number): number {
    if (!Number.isInteger(n) || n < 1 || n > TWO_POW_32) {
      throw new RangeError(`Rng.int needs an integer from 1 to 2^32, got ${n}.`);
    }
    const limit = TWO_POW_32 - (TWO_POW_32 % n);
    let x = this.nextUint32();
    while (x >= limit) x = this.nextUint32();
    return x % n;
  }
}

/** Fisher–Yates: returns a new, uniformly shuffled array and leaves the input alone. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  /* eslint-disable security/detect-object-injection -- i and j are integer indexes into a local array */
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const swap = out[i] as T;
    out[i] = out[j] as T;
    out[j] = swap;
  }
  /* eslint-enable security/detect-object-injection */
  return out;
}
