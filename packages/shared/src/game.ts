import {
  SHARES_PER_COMPANY,
  type CompanyId,
  type EngineErrorCode,
  type EngineEvent,
  type PlayerView,
  type Waiting,
} from '@stock-ex/engine';
import { z } from 'zod';

// Game contracts (spec 6), sent per socket. Every payload is built by the engine's projection
// for that socket's viewer, so no hand, seed or generator state of anyone else ever rides here.

/** Whose move the game is waiting on, and until when (server clock). Clients only display it. */
export interface GameTimerView {
  kind: NonNullable<Waiting>['kind'];
  playerIds: string[];
  /** Epoch ms on the server; line it up with `presence:ping`'s serverTime. */
  deadline: number;
  totalSeconds: number;
}

/**
 * Who plays a seat: its owner, a bot member, or a Medium bot standing in for an owner who left,
 * dropped for over GRACE_SECONDS, or timed out IDLE_TIMEOUTS_TO_AFK times in a row (G3, G4).
 */
export type SeatControl = 'human' | 'bot' | 'afk';

/** `game:state`: your own view of the game (spectators get the view with every hand hidden). */
export interface GameStateMessage {
  view: PlayerView;
  /** When the market opened (server clock, epoch ms), for the table clock; null if unknown. */
  startedAt: number | null;
  /** Null when nobody is waited on (Game Over). */
  timer: GameTimerView | null;
  /** By player id, for the table's AFK badges. */
  control: Record<string, SeatControl>;
}

/**
 * `game:events`: what happened between two versions, projected for you, for animations.
 * `fromVersion` is null for the events that created the game.
 */
export interface GameEventsMessage {
  fromVersion: number | null;
  toVersion: number;
  events: EngineEvent[];
}

// Moves (spec 6). The schemas mirror the engine's `Action`; game.test.ts fails to compile if the
// two drift apart. The engine still checks every move: these only keep malformed input out.

const COMPANY_IDS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as const satisfies readonly CompanyId[];
export const companyIdSchema = z.enum(COMPANY_IDS);
/** Deck card ids look like `C1:+10:2`, `FX:-:0` or `WF:DEBENTURE:1`. */
const cardIdSchema = z.string().regex(/^[A-Z0-9]{2}:[A-Z_+\-0-9]{1,24}:\d{1,2}$/);
/** Lots of 1,000 are the engine's check; this only bounds the number. */
const qtySchema = z.number().int().min(0).max(SHARES_PER_COMPANY);

/** A trading turn: buy, sell, pass or play a windfall card. */
export const tradingActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('BUY'), companyId: companyIdSchema, qty: qtySchema }).strict(),
  z.object({ type: z.literal('SELL'), companyId: companyIdSchema, qty: qtySchema }).strict(),
  z.object({ type: z.literal('PASS') }).strict(),
  z.object({ type: z.literal('PLAY_LOAN_STOCK'), cardId: cardIdSchema }).strict(),
  z
    .object({ type: z.literal('PLAY_DEBENTURE'), cardId: cardIdSchema, companyId: companyIdSchema })
    .strict(),
  z
    .object({
      type: z.literal('PLAY_RIGHTS_ISSUE'),
      cardId: cardIdSchema,
      companyId: companyIdSchema,
      qty: qtySchema,
    })
    .strict(),
]);

/** A decision: a Rights Issue offer, a Chairman/Director withdrawal, or Share Suspended. */
export const decisionActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('RIGHTS_OFFER'), qty: qtySchema }).strict(),
  z
    .object({
      type: z.literal('PRIVILEGE'),
      companyId: companyIdSchema,
      cardId: cardIdSchema.nullable(),
    })
    .strict(),
  z.object({ type: z.literal('SUSPEND'), companyId: companyIdSchema.nullable() }).strict(),
]);

/** Client-made id for one move, so a resend after a dropped reply is applied only once. */
export const actionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

const move = <A extends z.ZodType>(action: A) =>
  z
    .object({
      actionId: actionIdSchema,
      /** The game version the move was made against; a stale move is refused. */
      version: z.number().int().min(0),
      action,
    })
    .strict();

export const gameActionSchema = move(tradingActionSchema);
export const gameDecisionSchema = move(decisionActionSchema);
export type GameAction = z.infer<typeof gameActionSchema>;
export type GameDecision = z.infer<typeof gameDecisionSchema>;

/** The reply to an accepted move (or to a resend of one). */
export interface GameMoveResult {
  /** The game version after the move. */
  version: number;
}

/** Engine refusal codes, passed through to the player in `SocketError.engineCode`. */
export type GameErrorCode = EngineErrorCode;
