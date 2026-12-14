import { describe, expect, it } from 'vitest';
import type { GameSocket } from './game-socket';
import { bestOffset, measureServerOffset, offsetOf } from './server-clock';

describe('server clock', () => {
  it('assumes the server answered halfway through the round trip', () => {
    expect(offsetOf({ sentAt: 1_000, receivedAt: 1_200, serverTime: 61_100 })).toBe(60_000);
  });

  it('trusts the sample with the shortest round trip', () => {
    expect(
      bestOffset([
        { sentAt: 0, receivedAt: 900, serverTime: 5_000 },
        { sentAt: 1_000, receivedAt: 1_040, serverTime: 3_020 },
      ]),
    ).toBe(2_000);
    expect(bestOffset([])).toBeNull();
  });

  it('pings the server and skips replies that never came', async () => {
    let clock = 10_000;
    const replies = [
      () => Promise.reject(new Error('operation has timed out')),
      () => Promise.resolve({ ok: true, data: { serverTime: clock + 4_990 } }),
      () => Promise.resolve({ ok: false, error: { code: 'internal', message: 'x' } }),
    ];
    const socket = {
      timeout: () => ({
        emitWithAck: () => {
          clock += 10;
          const reply = replies.shift();
          clock += 10;
          return reply ? reply() : Promise.reject(new Error('no more'));
        },
      }),
    } as unknown as GameSocket;

    // The one good reply: sent at 10,020, back at 10,040, server said 15,030 → +5,000.
    expect(await measureServerOffset(socket, 3, () => clock)).toBe(5_000);
  });
});
