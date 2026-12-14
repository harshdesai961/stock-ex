import type { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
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

  it('serves client events until shutdown begins, then answers them unavailable', async () => {
    const inFlight = new InFlight();
    const logger = { error: vi.fn() } as unknown as Logger;
    expect(await inFlight.serve(logger, 'e', () => Promise.resolve({ ok: true, data: 1 }))).toEqual(
      {
        ok: true,
        data: 1,
      },
    );
    inFlight.stopAccepting();
    const handler = vi.fn(() => Promise.resolve({ ok: true as const, data: 2 }));
    expect(await inFlight.serve(logger, 'e', handler)).toMatchObject({
      ok: false,
      error: { code: 'unavailable' },
    });
    expect(handler).not.toHaveBeenCalled();
  });
});
