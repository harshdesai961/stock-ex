import { Injectable } from '@nestjs/common';
import { withTimeout } from '../common/with-timeout.js';

/**
 * Work that outlives the event that started it: disconnect handlers and game jobs (timers,
 * bots, the countdown). On shutdown the Socket.IO adapter closes the server (so nothing new starts), waits
 * for this work to finish, and only then closes its Redis clients, so no handler broadcasts
 * through a closed connection.
 */
@Injectable()
export class InFlight {
  private readonly pending = new Set<Promise<unknown>>();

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
