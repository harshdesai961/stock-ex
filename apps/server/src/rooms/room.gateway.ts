import { randomInt } from 'node:crypto';
import { Inject, Logger } from '@nestjs/common';
import {
  type OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import {
  BOT_NAMES,
  roomAddBotSchema,
  roomCreateSchema,
  roomEmptySchema,
  roomJoinSchema,
  roomKickSchema,
  roomRemoveBotSchema,
  roomUpdateSettingsSchema,
  type Ack,
  type RoomJoined,
} from '@stock-ex/shared';
import { GameQueue } from '../game/game-queue.js';
import { GameStore } from '../game/game-store.js';
import { stateFor, viewerChannel } from '../game/game-views.js';
import { GAME_TIMING, type GameTiming } from '../game/timing.js';
import { AiClient } from '../ai/ai-client.js';
import { InFlight } from '../realtime/in-flight.js';
import { LIMITS, RateLimitService } from '../realtime/rate-limit.js';
import { badRequest, type GameServer, type GameSocket } from '../realtime/socket.gateway.js';
import { ChatStore } from './chat-store.js';
import * as rules from './room-rules.js';
import { newMemberId, newRoomCode, RoomStore } from './room-store.js';

/** The Socket.IO room every member of a lobby is in; broadcasts go here. */
export const roomChannel = (code: string) => `room:${code}`;
/** Every tab of one member, on any server, so a kick reaches them all without asking around. */
const memberChannel = (code: string, memberId: string) => `member:${code}:${memberId}`;
export const BAD_PAYLOAD = 'That message wasn’t in the expected format.';
const TOO_MANY: Ack<never> = {
  ok: false,
  error: { code: 'rate_limited', message: 'You’ve made a lot of rooms and bots. Wait a minute.' },
};
const NO_AI: Ack<never> = {
  ok: false,
  error: { code: 'forbidden', message: 'AI players are not available on this server.' },
};
export const NOT_IN_ROOM: Ack<never> = {
  ok: false,
  error: { code: 'not_found', message: 'You aren’t in a room.' },
};

/**
 * Room lobby events (spec 6): create, join by code, take a seat or watch, leave, kick, and the
 * host's settings and bots.
 * Identity always comes from `socket.data.identity` (set by the auth middleware); payloads
 * only ever name a room code or an opaque member id.
 */
@WebSocketGateway()
export class RoomGateway implements OnGatewayDisconnect<GameSocket> {
  private readonly logger = new Logger(RoomGateway.name);
  @WebSocketServer() private readonly server!: GameServer;

  constructor(
    @Inject(RoomStore) private readonly store: RoomStore,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(ChatStore) private readonly chat: ChatStore,
    @Inject(GameStore) private readonly games: GameStore,
    @Inject(GameQueue) private readonly jobs: GameQueue,
    @Inject(GAME_TIMING) private readonly timing: GameTiming,
    @Inject(InFlight) private readonly inFlight: InFlight,
    @Inject(AiClient) private readonly ai: AiClient,
  ) {}

  @SubscribeMessage('room:create')
  create(socket: GameSocket, payload: unknown): Promise<Ack<RoomJoined>> {
    return this.inFlight.serve(this.logger, 'room:create', () => this.onCreate(socket, payload));
  }

  private async onCreate(socket: GameSocket, payload: unknown): Promise<Ack<RoomJoined>> {
    const input = parse(roomCreateSchema, payload);
    if (!input) return badRequest(BAD_PAYLOAD);
    const { identity } = socket.data;
    if (!(await this.allowNew(identity.id))) return TOO_MANY;
    await this.leaveCurrent(socket);
    for (let attempt = 0; attempt < 5; attempt++) {
      const room = rules.newRoom(newRoomCode(), identity, input.settings, newMemberId(), socket.id);
      if (await this.store.create(room)) return this.enter(socket, room);
    }
    this.logger.error('could not find a free room code');
    return { ok: false, error: { code: 'internal', message: 'Couldn’t open a room. Try again.' } };
  }

  @SubscribeMessage('room:join')
  join(socket: GameSocket, payload: unknown): Promise<Ack<RoomJoined>> {
    return this.inFlight.serve(this.logger, 'room:join', () => this.onJoin(socket, payload));
  }

  private async onJoin(socket: GameSocket, payload: unknown): Promise<Ack<RoomJoined>> {
    const input = parse(roomJoinSchema, payload);
    if (!input) return badRequest('Check the room code and try again.');
    if (socket.data.roomCode !== input.code) await this.leaveCurrent(socket);
    const outcome = await this.store.update(input.code, (room) =>
      rules.join(room, socket.data.identity, input.as, newMemberId(), socket.id),
    );
    return outcome.ok && outcome.room ? this.enter(socket, outcome.room) : failure(outcome);
  }

  @SubscribeMessage('room:takeSeat')
  takeSeat(socket: GameSocket, payload: unknown): Promise<Ack<RoomJoined>> {
    return this.inFlight.serve(this.logger, 'room:takeSeat', () =>
      this.change(socket, payload, rules.takeSeat),
    );
  }

  @SubscribeMessage('room:spectate')
  spectate(socket: GameSocket, payload: unknown): Promise<Ack<RoomJoined>> {
    return this.inFlight.serve(this.logger, 'room:spectate', () =>
      this.change(socket, payload, rules.spectate),
    );
  }

  @SubscribeMessage('room:leave')
  leave(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return this.inFlight.serve(this.logger, 'room:leave', () => this.onLeave(socket, payload));
  }

  private async onLeave(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    if (!parse(roomEmptySchema, payload)) return badRequest(BAD_PAYLOAD);
    if (!socket.data.roomCode) return NOT_IN_ROOM;
    await this.leaveCurrent(socket);
    return { ok: true, data: null };
  }

  @SubscribeMessage('room:kick')
  kick(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return this.inFlight.serve(this.logger, 'room:kick', () => this.onKick(socket, payload));
  }

  private async onKick(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    const input = parse(roomKickSchema, payload);
    if (!input) return badRequest(BAD_PAYLOAD);
    const code = socket.data.roomCode;
    if (!code) return NOT_IN_ROOM;
    const outcome = await this.store.update(code, (room) =>
      rules.kick(room, socket.data.identity.id, input.memberId),
    );
    if (!outcome.ok) return failure(outcome);
    if (outcome.removed) this.evict(code, outcome.removed.memberId);
    this.broadcast(code, outcome.room);
    return { ok: true, data: null };
  }

  @SubscribeMessage('room:updateSettings')
  updateSettings(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return this.inFlight.serve(this.logger, 'room:updateSettings', () =>
      this.onUpdateSettings(socket, payload),
    );
  }

  private async onUpdateSettings(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    const input = parse(roomUpdateSettingsSchema, payload);
    if (!input) return badRequest('Those settings aren’t allowed.');
    return this.hostChange(socket, (room, identityId) =>
      rules.updateSettings(room, identityId, input),
    );
  }

  @SubscribeMessage('room:addBot')
  addBot(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return this.inFlight.serve(this.logger, 'room:addBot', () => this.onAddBot(socket, payload));
  }

  private async onAddBot(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    const input = parse(roomAddBotSchema, payload);
    if (!input) return badRequest(BAD_PAYLOAD);
    if (!socket.data.roomCode) return NOT_IN_ROOM;
    // AI players need the AI worker (FEATURE_AI, docs/AI_PLAN.md A9).
    if (input.level === 'llm' && !this.ai.enabled) return NO_AI;
    if (!(await this.allowNew(socket.data.identity.id))) return TOO_MANY;
    const names = shuffled(BOT_NAMES);
    return this.hostChange(socket, (room, identityId) =>
      rules.addBot(room, identityId, input.level, newMemberId(), names),
    );
  }

  @SubscribeMessage('room:removeBot')
  removeBot(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return this.inFlight.serve(this.logger, 'room:removeBot', () =>
      this.onRemoveBot(socket, payload),
    );
  }

  private async onRemoveBot(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    const input = parse(roomRemoveBotSchema, payload);
    if (!input) return badRequest(BAD_PAYLOAD);
    return this.hostChange(socket, (room, identityId) =>
      rules.removeBot(room, identityId, input.memberId),
    );
  }

  handleDisconnect(socket: GameSocket) {
    // Tracked so shutdown waits for it before closing Redis.
    return this.inFlight.track(this.onDisconnect(socket));
  }

  /**
   * The room keeps each person's socket ids, so this needs no round trip to the other servers:
   * if another tab is still open, only this socket is forgotten.
   */
  private async onDisconnect(socket: GameSocket) {
    const code = socket.data.roomCode;
    if (!code) return;
    const outcome = await this.store.update(code, (room) =>
      rules.disconnect(room, socket.data.identity.id, socket.id, Date.now()),
    );
    if (!outcome.ok) return;
    this.broadcast(code, outcome.room);
    // The timer keeps running meanwhile (G2); a bot takes the seat if they aren't back in time.
    if (outcome.away) await this.awayJob(code, outcome.away, this.timing.graceMs);
  }

  private awayJob(code: string, away: rules.Away, delayMs: number) {
    return this.jobs.add({ kind: 'afk', code, ...away }, delayMs).catch((error: unknown) => {
      this.logger.error({ code, error }, 'could not schedule the away check');
    });
  }

  private async change(
    socket: GameSocket,
    payload: unknown,
    rule: (room: rules.RoomState, identityId: string) => rules.Outcome,
  ): Promise<Ack<RoomJoined>> {
    if (!parse(roomEmptySchema, payload)) return badRequest(BAD_PAYLOAD);
    const code = socket.data.roomCode;
    if (!code) return NOT_IN_ROOM;
    const outcome = await this.store.update(code, (room) => rule(room, socket.data.identity.id));
    return outcome.ok && outcome.room ? this.enter(socket, outcome.room) : failure(outcome);
  }

  /** Spec 12.2: 20 new rooms or bots a minute per person, one shared budget. */
  private allowNew(identityId: string) {
    return this.limits.allow(`room:create:${identityId}`, LIMITS.roomsPerUser);
  }

  /** A host-only lobby change: the rule checks the host; everyone sees the new room. */
  private async hostChange(
    socket: GameSocket,
    rule: (room: rules.RoomState, identityId: string) => rules.Outcome,
  ): Promise<Ack<null>> {
    const code = socket.data.roomCode;
    if (!code) return NOT_IN_ROOM;
    const outcome = await this.store.update(code, (room) => rule(room, socket.data.identity.id));
    if (!outcome.ok) return failure(outcome);
    this.broadcast(code, outcome.room);
    return { ok: true, data: null };
  }

  /** Puts the socket in the room's channel, tells everyone, and replies with the caller's place. */
  private async enter(socket: GameSocket, room: rules.RoomState): Promise<Ack<RoomJoined>> {
    await socket.join(roomChannel(room.code));
    socket.data.roomCode = room.code;
    // The game channel follows the seat: a player's own, or the spectators'.
    const viewer = rules.viewerOf(room, socket.data.identity.id);
    const channel = viewerChannel(room.code, viewer);
    if (socket.data.viewerChannel && socket.data.viewerChannel !== channel) {
      await socket.leave(socket.data.viewerChannel);
    }
    await socket.join(channel);
    socket.data.viewerChannel = channel;
    this.broadcast(room.code, room);
    const joined = rules.joinedAs(room, socket.data.identity.id);
    if (!joined) return NOT_IN_ROOM;
    const tabs = memberChannel(room.code, joined.you.memberId);
    if (socket.data.memberChannel && socket.data.memberChannel !== tabs) {
      await socket.leave(socket.data.memberChannel);
    }
    await socket.join(tabs);
    socket.data.memberChannel = tabs;
    // Rejoining or refreshing mid-game: the game picks up where it is.
    if (room.status === 'playing' || room.status === 'finished') {
      const snapshot = await this.games.get(room.code);
      if (snapshot) socket.emit('game:state', stateFor(snapshot, viewer));
    }
    return { ok: true, data: { ...joined, chat: await this.chat.history(room.code) } };
  }

  private async leaveCurrent(socket: GameSocket) {
    const code = socket.data.roomCode;
    if (!code) return;
    socket.data.roomCode = undefined;
    await socket.leave(roomChannel(code));
    for (const channel of [socket.data.viewerChannel, socket.data.memberChannel]) {
      if (channel) await socket.leave(channel);
    }
    socket.data.viewerChannel = undefined;
    socket.data.memberChannel = undefined;
    const outcome = await this.store.update(code, (room) =>
      rules.leave(room, socket.data.identity.id, Date.now()),
    );
    if (!outcome.ok) return;
    this.broadcast(code, outcome.room);
    // Leaving mid-game hands the seat to a bot at once (G3).
    if (outcome.away) await this.awayJob(code, outcome.away, 0);
  }

  /**
   * Takes every tab of a kicked member out of the room's channels, on every server, through
   * their member channel (no round trip to the other servers). A tab that keeps the room code
   * finds itself no longer a member on its next message.
   */
  private evict(code: string, memberId: string) {
    const tabs = memberChannel(code, memberId);
    this.server.to(tabs).emit('room:removed', { reason: 'kicked' });
    this.server
      .in(tabs)
      .socketsLeave([
        roomChannel(code),
        viewerChannel(code, null),
        viewerChannel(code, memberId),
        tabs,
      ]);
  }

  /** Tells the room about a change; a closed room (null) also loses its chat history. */
  private broadcast(code: string, room: rules.RoomState | null) {
    if (room) this.server.to(roomChannel(code)).emit('room:state', rules.view(room));
    else void this.chat.clear(code).catch(() => undefined);
  }
}

/** Any Zod schema from @stock-ex/shared; typed structurally so the server needn't depend on zod. */
interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export function parse<T>(schema: Schema<T>, payload: unknown): T | null {
  const result = schema.safeParse(payload ?? {});
  return result.success ? result.data : null;
}

/** Random order from node:crypto (sort by random keys below 2^48, its limit), so bot names aren't guessable. */
function shuffled<T>(items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, key: randomInt(2 ** 48 - 1) }))
    .sort((a, b) => a.key - b.key)
    .map(({ item }) => item);
}

export function failure(outcome: rules.Outcome): Ack<never> {
  return outcome.ok ? NOT_IN_ROOM : { ok: false, error: outcome.error };
}
