import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { AI_QUEUE, AI_QUEUE_PREFIX, type AiJob } from '@stock-ex/shared';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { SERVER_ENV, type ServerEnv } from '../config/env.js';

// The game server's side of the `ai` queue (docs/AI_PLAN.md A8). Only the worker holds model
// keys; the server sends a job, waits up to a deadline, and checks the reply with Zod like any
// other external input. Every failure (AI off, worker down, slow, bad reply) is `null`, and
// each caller has its own fallback. Callers never wait inside a room's queue.

/** Anything with Zod's safeParse: the reply's contract. */
export interface ReplyCheck<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
}

@Injectable()
export class AiClient implements OnApplicationShutdown {
  private readonly logger = new Logger(AiClient.name);
  readonly enabled: boolean;
  private readonly queue: Queue | null = null;
  private readonly events: QueueEvents | null = null;
  private readonly connections: Redis[] = [];

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    this.enabled = env.FEATURE_AI;
    if (!this.enabled) return;
    const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    // QueueEvents blocks on a stream read, so BullMQ needs maxRetriesPerRequest: null there.
    const blocking = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
    this.connections.push(connection, blocking);
    this.queue = new Queue(AI_QUEUE, { prefix: AI_QUEUE_PREFIX, connection });
    this.events = new QueueEvents(AI_QUEUE, { prefix: AI_QUEUE_PREFIX, connection: blocking });
    this.events.on('error', () => {
      // Each waiting call reports its own failure; this just stops unhandled-error noise.
    });
  }

  /** The worker's reply, checked against `schema`, or null after `deadlineMs` or any failure. */
  async run<T>(job: AiJob, schema: ReplyCheck<T>, deadlineMs: number): Promise<T | null> {
    if (!this.queue || !this.events) return null;
    const started = Date.now();
    try {
      const added = await this.queue.add(job.kind, job, {
        attempts: 1,
        removeOnComplete: { age: 60 },
        removeOnFail: { age: 600 },
      });
      const reply: unknown = await added.waitUntilFinished(this.events, deadlineMs);
      const parsed = schema.safeParse(reply);
      if (parsed.success) return parsed.data;
      this.logger.warn({ kind: job.kind }, 'AI worker replied outside the contract');
      return null;
    } catch (error) {
      // Slow or failed: the fallback answers. Only the kind and timing are logged (spec 9.3).
      this.logger.warn(
        { kind: job.kind, ms: Date.now() - started, error: (error as Error).name },
        'AI job fell back',
      );
      return null;
    }
  }

  async onApplicationShutdown() {
    await this.events?.close();
    await this.queue?.close();
    await Promise.all(this.connections.map((c) => c.quit().catch(() => undefined)));
  }
}
