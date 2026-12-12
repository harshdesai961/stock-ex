import type { Logger } from '@nestjs/common';
import type { Ack } from '@stock-ex/shared';

/**
 * Runs a socket handler so that an exception still answers the client, with a typed `internal`
 * error, instead of leaving it waiting for an acknowledgement that never comes.
 */
export async function guarded<T>(
  logger: Logger,
  event: string,
  handler: () => Promise<Ack<T>>,
): Promise<Ack<T>> {
  try {
    return await handler();
  } catch (error) {
    logger.error({ event, error }, 'socket handler failed');
    return { ok: false, error: { code: 'internal', message: 'Something went wrong. Try again.' } };
  }
}
