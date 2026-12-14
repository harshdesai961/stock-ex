import type { Ack, PresencePong } from '@stock-ex/shared';
import type { GameSocket } from './game-socket';

// Timers belong to the server (spec 6); the table only counts down to the server's deadline.
// A computer clock that is a minute off would show a minute too much or too little, so the
// table measures the difference with `presence:ping` (docs/WEB_APP_PLAN.md W7).

export interface ClockSample {
  /** This computer's clock when the ping left and when the reply came back (ms). */
  readonly sentAt: number;
  readonly receivedAt: number;
  /** The server's clock in the reply (ms). */
  readonly serverTime: number;
}

/** Server clock minus local clock, assuming the server answered halfway through the trip. */
export function offsetOf(sample: ClockSample): number {
  return Math.round(sample.serverTime - (sample.sentAt + sample.receivedAt) / 2);
}

/** The sample with the shortest round trip has the least room for error, so it wins. */
export function bestOffset(samples: readonly ClockSample[]): number | null {
  let best: ClockSample | null = null;
  for (const sample of samples) {
    const trip = sample.receivedAt - sample.sentAt;
    if (!best || trip < best.receivedAt - best.sentAt) best = sample;
  }
  return best ? offsetOf(best) : null;
}

/** Pings a few times; null if no reply came (the table then uses the local clock). */
export async function measureServerOffset(
  socket: GameSocket,
  pings = 3,
  now: () => number = Date.now,
): Promise<number | null> {
  const samples: ClockSample[] = [];
  for (let i = 0; i < pings; i += 1) {
    const sentAt = now();
    try {
      const reply = (await socket
        .timeout(5000)
        .emitWithAck('presence:ping', {})) as Ack<PresencePong>;
      if (reply.ok) samples.push({ sentAt, receivedAt: now(), serverTime: reply.data.serverTime });
    } catch {
      // No reply in time: that sample is skipped.
    }
  }
  return bestOffset(samples);
}
