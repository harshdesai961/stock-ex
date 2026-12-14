import { Injectable, type Logger } from '@nestjs/common';
import type { Ack } from '@stock-ex/shared';
import { withTimeout } from '../common/with-timeout.js';
import { guarded } from './guard.js';

const UNAVAILABLE: Ack<never> = {
  ok: false,
  error: { code: 'unavailable', message: 'This server is restarting. Reconnecting…' },
};

/**
 * Work that outlives the event that started it: disconnect handlers and game jobs (timers,
 * bots, the countdown). On shutdown the Socket.IO adapter closes the server (so nothing new starts), waits
 * for this work to finish, and only then closes its Redis clients, so no handler broadcasts
 * through a closed connection.
 */
@Injectable()
export class InFlight {
  private readonly pending = new Set<Promise<unknown>>();
  private accepting = true;

  /**
   * Runs a client event's handler: refused with `unavailable` once shutdown has begun, guarded
   * so an exception still answers the client, and tracked so shutdown waits for it.
   */
  serve<T>(logger: Logger, event: string, handler: () => Promise<Ack<T>>): Promise<Ack<T>> {
    if (!this.accepting) return Promise.resolve(UNAVAILABLE);
    return this.track(guarded(logger, event, handler));
  }

  /** Shutdown has begun: new client events are refused; tracked work still finishes. */
  stopAccepting() {
    this.accepting = false;
  }

  track<T>(work: Promise<T>): Promise<T> {
    this.pending.add(work);
    const settle = () => this.pending.delete(work);
    work.then(settle, settle);
    return work;
  }

  /** Waits for tracked work, including work started meanwhile, for at most `ms`. */
  async drain(ms: number): Promise<void> {
    const loop = async () => {
      while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
    };
    await withTimeout(loop(), ms, 'draining socket work').catch(() => undefined);
  }
}
