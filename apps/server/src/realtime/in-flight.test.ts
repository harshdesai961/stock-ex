import { describe, expect, it } from 'vitest';
import { InFlight } from './in-flight.js';

describe('InFlight', () => {
  it('waits for tracked work, including work it starts, and for failures too', async () => {
    const work = new InFlight();
    const done: string[] = [];
    const later = (label: string, ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms)).then(() => done.push(label));
    void work.track(
      later('first', 10).then(() => void work.track(later('second', 10)).catch(() => undefined)),
    );
    work.track(Promise.reject(new Error('handler failed'))).catch(() => undefined);
    await work.drain(1000);
    expect(done).toEqual(['first', 'second']);
  });

  it('gives up after the time limit', async () => {
    const work = new InFlight();
    void work.track(new Promise(() => undefined));
    const started = Date.now();
    await work.drain(30);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
