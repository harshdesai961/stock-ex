import type { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { guarded } from './guard.js';

describe('guarded', () => {
  it('passes replies through and turns exceptions into an internal error', async () => {
    const logger = { error: vi.fn() } as unknown as Logger;
    expect(await guarded(logger, 'e', () => Promise.resolve({ ok: true, data: 1 }))).toEqual({
      ok: true,
      data: 1,
    });
    const failed = await guarded(logger, 'e', () => Promise.reject(new Error('boom')));
    expect(failed).toMatchObject({ ok: false, error: { code: 'internal' } });
    expect(JSON.stringify(failed)).not.toContain('boom');
  });
});
