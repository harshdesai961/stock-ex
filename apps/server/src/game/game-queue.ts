import { Inject, Injectable, Logger } from '@nestjs/common';
import { Queue, Worker, type Job, type JobsOptions } from 'bullmq';
import { gameJobSchema, type GameJob } from '@stock-ex/shared';
import { Redis } from 'ioredis';
import { SERVER_ENV, type ServerEnv } from '../config/env.js';

// The `game` queue (docs/GAME_SERVER_PLAN.md 5.4, ADR-0012): the start countdown, timers and bot
// moves as delayed BullMQ jobs, so they survive restarts and run on whichever server is free.
// Job ids are deterministic, so adding the same job twice keeps one.

const QUEUE = 'game';
const PREFIX = 'stockex:bull';
const OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 200 },
  removeOnComplete: true,
  removeOnFail: 100,
};

/** Saving a game waits on Postgres, so it retries for longer (about a minute in all). */
const SAVE_OPTIONS: JobsOptions = {
  attempts: 6,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: true,
  removeOnFail: 100,
};

/** BullMQ ids may not contain ':', so the parts are joined with '.'. */
export function jobId(job: GameJob): string {
  switch (job.kind) {
    case 'countdown':
      return `${job.code}.countdown.${job.startsAt}`;
    case 'timeout':
      return `${job.code}.${job.version}.timeout`;
    case 'bot':
      return `${job.code}.${job.version}.bot.${job.playerId}`;
    case 'afk':
      return `${job.code}.afk.${job.memberId}.${job.since}`;
    case 'persist':
      return `persist.${job.gameId}`;
    case 'maintenance':
      return 'maintenance';
  }
}

@Injectable()
export class GameQueue {
  private readonly logger = new Logger(GameQueue.name);
  private readonly queue: Queue;
  private readonly url: string;
  /** BullMQ leaves connections it was given open, so they are closed here. */
  private readonly connections: Redis[] = [];
  private worker: Worker | null = null;

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    this.url = env.REDIS_URL;
    const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    this.connections.push(connection);
    this.queue = new Queue(QUEUE, { prefix: PREFIX, connection });
  }

  async add(job: GameJob, delayMs: number): Promise<void> {
    await this.queue.add(job.kind, job, {
      ...(job.kind === 'persist' ? SAVE_OPTIONS : OPTIONS),
      jobId: jobId(job),
      delay: Math.max(0, Math.round(delayMs)),
    });
  }

  /**
   * The daily account clean-up (docs/PERSISTENCE_PLAN.md P13) at 03:00 IST. A job scheduler
   * lives in Redis, so every server calling this keeps one schedule, and one server runs it.
   */
  async scheduleMaintenance(): Promise<void> {
    const job: GameJob = { kind: 'maintenance' };
    await this.queue.upsertJobScheduler(
      'maintenance',
      { pattern: '0 3 * * *', tz: 'Asia/Kolkata' },
      { name: job.kind, data: job, opts: { removeOnComplete: true, removeOnFail: 20 } },
    );
  }

  /** Best effort: a countdown job that still runs finds the countdown gone. */
  async removeCountdown(code: string, startsAt: number): Promise<void> {
    await this.queue.remove(`${code}.countdown.${startsAt}`).catch(() => 0);
  }

  /** Starts this server's worker. A payload that fails the schema is dropped, not retried. */
  start(handle: (job: GameJob) => Promise<void>) {
    // Workers block on Redis, so BullMQ requires maxRetriesPerRequest: null here.
    const connection = new Redis(this.url, { maxRetriesPerRequest: null });
    this.connections.push(connection);
    this.worker = new Worker(
      QUEUE,
      async (job: Job) => {
        const parsed = gameJobSchema.safeParse(job.data);
        if (!parsed.success) {
          this.logger.error({ id: job.id }, 'dropped a game job with a bad payload');
          return;
        }
        await handle(parsed.data);
      },
      {
        prefix: PREFIX,
        concurrency: 8,
        connection,
      },
    );
    this.worker.on('failed', (job, error) => {
      this.logger.warn({ id: job?.id, error }, 'game job failed');
    });
  }

  /** Lets running jobs finish, then closes the worker and the queue. */
  async close(): Promise<void> {
    await this.worker?.close();
    await this.queue.close();
    await Promise.all(this.connections.map((c) => c.quit().catch(() => undefined)));
  }
}
