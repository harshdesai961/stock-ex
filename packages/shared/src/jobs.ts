import { z } from 'zod';
import { memberIdSchema, roomCodeSchema } from './room.js';

// Payloads of the game server's BullMQ jobs (docs/GAME_SERVER_PLAN.md 5.4). Checked when a job
// comes back out of Redis, like any other external input.

const version = z.number().int().min(0);

export const gameJobSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('countdown'),
      code: roomCodeSchema,
      startsAt: z.number().int(),
      /** The starting server's timing, so whichever server opens the market uses it. */
      turnMs: z.number().int().positive().nullable(),
      decisionMs: z.number().int().positive(),
      botMinMs: z.number().int().min(0),
      botMaxMs: z.number().int().min(0),
    })
    .strict(),
  z.object({ kind: z.literal('timeout'), code: roomCodeSchema, version }).strict(),
  z
    .object({ kind: z.literal('bot'), code: roomCodeSchema, version, playerId: memberIdSchema })
    .strict(),
]);
export type GameJob = z.infer<typeof gameJobSchema>;
