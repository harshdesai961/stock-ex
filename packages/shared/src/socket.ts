import { z } from 'zod';
import type { BotThoughtMessage, HeadlinesMessage } from './ai.js';
import { chatReportSchema, chatSendSchema, type ChatMessage } from './chat.js';
import {
  gameActionSchema,
  gameDecisionSchema,
  type GameErrorCode,
  type GameEventsMessage,
  type GameMoveResult,
  type GameStateMessage,
} from './game.js';
import {
  roomAddBotSchema,
  roomCreateSchema,
  roomEmptySchema,
  roomJoinSchema,
  roomKickSchema,
  roomRemoveBotSchema,
  roomRematchSchema,
  roomUpdateSettingsSchema,
  type RoomJoined,
  type RoomView,
} from './room.js';

// Socket contracts shared by the game server and the browser (spec 6). Every event a client
// sends is Zod-checked on the server; every reply uses the same acknowledgement shape.
// Room, game and chat events are added here slice by slice.

/** WebSocket only: no long-polling fallback, so several servers need no sticky sessions. */
export const SOCKET_TRANSPORTS = ['websocket'] as const;
/** Largest message the server accepts (spec 12.2: small maxHttpBufferSize). */
export const SOCKET_MAX_MESSAGE_BYTES = 16 * 1024;

/**
 * Why the server refused a connection, sent as `connect_error.data.code`.
 * "expired": fetch a new token from /api/socket-token and reconnect.
 * "rate_limited": wait a minute. The others: stop retrying.
 */
export const connectRefusalSchema = z.enum(['bad_origin', 'expired', 'invalid', 'rate_limited']);
export type ConnectRefusal = z.infer<typeof connectRefusalSchema>;

export const socketErrorCodeSchema = z.enum([
  'bad_request',
  'rate_limited',
  'forbidden',
  'not_found',
  /** The request clashes with the room as it is now: seats full, name taken, already there. */
  'conflict',
  'internal',
  /** The server is shutting down; reconnect (the client lands on another server). */
  'unavailable',
]);
export type SocketErrorCode = z.infer<typeof socketErrorCodeSchema>;

export interface SocketError {
  code: SocketErrorCode;
  /** Plain-language text that is safe to show to the player. */
  message: string;
  /** For a refused game move: the engine's reason (`NOT_YOUR_TURN`, `STALE_VERSION`, …). */
  engineCode?: GameErrorCode;
}

/** Every acknowledgement: either the result or a typed error, never a thrown exception. */
export type Ack<T> = { ok: true; data: T } | { ok: false; error: SocketError };

export const presencePingSchema = z.object({}).strict();
export interface PresencePong {
  /** Server clock in ms, so the browser can line its countdowns up with the server's timers. */
  serverTime: number;
}

/** Client → server events, each with its payload schema. */
export const clientEvents = {
  'presence:ping': presencePingSchema,
  'room:create': roomCreateSchema,
  'room:join': roomJoinSchema,
  'room:takeSeat': roomEmptySchema,
  'room:spectate': roomEmptySchema,
  'room:leave': roomEmptySchema,
  'room:kick': roomKickSchema,
  'room:updateSettings': roomUpdateSettingsSchema,
  'room:addBot': roomAddBotSchema,
  'room:removeBot': roomRemoveBotSchema,
  'room:start': roomEmptySchema,
  'room:cancelStart': roomEmptySchema,
  'room:rematch': roomRematchSchema,
  'game:action': gameActionSchema,
  'game:decision': gameDecisionSchema,
  'game:takeBackControl': roomEmptySchema,
  'chat:send': chatSendSchema,
  'chat:report': chatReportSchema,
} as const;
export type ClientEvent = keyof typeof clientEvents;

/** Server → client events. `error` reports problems that have no acknowledgement to ride on. */
export interface ServerToClientEvents {
  error: (error: SocketError) => void;
  /** The room changed; sent to everyone in it. */
  'room:state': (room: RoomView) => void;
  /** You are no longer in the room (kicked, or the room closed). */
  'room:removed': (reason: { reason: 'kicked' | 'closed' }) => void;
  /** Your own view of the game: after it starts, after every change, and when you rejoin. */
  'game:state': (message: GameStateMessage) => void;
  /** What just happened in the game, projected for you. */
  'game:events': (message: GameEventsMessage) => void;
  /** A new chat message in your room. */
  'chat:message': (message: ChatMessage) => void;
  /** An AI bot's short comment on its move (FEATURE_AI). */
  'game:botThought': (message: BotThoughtMessage) => void;
  /** Fictional headlines for the period's big movers (FEATURE_AI). */
  'game:headlines': (message: HeadlinesMessage) => void;
}

type Handler<E extends ClientEvent, R> = (
  payload: z.input<(typeof clientEvents)[E]>,
  ack: (reply: Ack<R>) => void,
) => void;

export interface ClientToServerEvents {
  'presence:ping': Handler<'presence:ping', PresencePong>;
  'room:create': Handler<'room:create', RoomJoined>;
  'room:join': Handler<'room:join', RoomJoined>;
  'room:takeSeat': Handler<'room:takeSeat', RoomJoined>;
  'room:spectate': Handler<'room:spectate', RoomJoined>;
  'room:leave': Handler<'room:leave', null>;
  'room:kick': Handler<'room:kick', null>;
  'room:updateSettings': Handler<'room:updateSettings', null>;
  'room:addBot': Handler<'room:addBot', null>;
  'room:removeBot': Handler<'room:removeBot', null>;
  'room:start': Handler<'room:start', null>;
  'room:cancelStart': Handler<'room:cancelStart', null>;
  'room:rematch': Handler<'room:rematch', null>;
  'game:action': Handler<'game:action', GameMoveResult>;
  'game:decision': Handler<'game:decision', GameMoveResult>;
  'game:takeBackControl': Handler<'game:takeBackControl', null>;
  'chat:send': Handler<'chat:send', ChatMessage>;
  'chat:report': Handler<'chat:report', null>;
}
