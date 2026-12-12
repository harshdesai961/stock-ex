import { Injectable } from '@nestjs/common';

/**
 * Runs tasks one at a time per key, in arrival order, within this process. Rooms and games share
 * one queue keyed by room code, so a change that touches both (starting a game) can't interleave
 * with any other change to that room. Across processes, compare-and-set saves do the same job.
 */
@Injectable()
export class KeyedQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const next = previous.then(task);
    const tail = next.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return next;
  }
}
