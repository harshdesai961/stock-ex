import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { createGame, PLAYERS_MIN, type EngineEvent } from '@stock-ex/engine';
import { roomEmptySchema, type Ack } from '@stock-ex/shared';
import { InFlight } from '../realtime/in-flight.js';
import { badRequest, type GameServer, type GameSocket } from '../realtime/socket.gateway.js';
import { BAD_PAYLOAD, failure, NOT_IN_ROOM, parse, roomChannel } from '../rooms/room.gateway.js';
import * as rules from '../rooms/room-rules.js';
import { RoomStore } from '../rooms/room-store.js';
import { KeyedQueue } from '../store/keyed-queue.js';
import { GameStore, type GameSnapshot } from './game-store.js';
import { eventsFor, stateFor } from './game-views.js';
import { GAME_TIMING, type GameTiming } from './timing.js';

/**
 * Starting a game (docs/GAME_SERVER_PLAN.md 5.1): the host's countdown, creating the game when
 * it runs out, and sending every socket its own view. The countdown is an in-process timer for
 * now; BullMQ jobs replace it, with restart recovery, in M2 PR 5.
 */
@WebSocketGateway()
export class GameGateway implements OnApplicationShutdown {
  private readonly logger = new Logger(GameGateway.name);
  @WebSocketServer() private readonly server!: GameServer;
  private readonly countdowns = new Map<string, NodeJS.Timeout>();

  constructor(
    @Inject(RoomStore) private readonly rooms: RoomStore,
    @Inject(GameStore) private readonly games: GameStore,
    @Inject(KeyedQueue) private readonly queue: KeyedQueue,
    @Inject(GAME_TIMING) private readonly timing: GameTiming,
    @Inject(InFlight) private readonly inFlight: InFlight,
  ) {}

  @SubscribeMessage('room:start')
  async start(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    if (!parse(roomEmptySchema, payload)) return badRequest(BAD_PAYLOAD);
    const code = socket.data.roomCode;
    if (!code) return NOT_IN_ROOM;
    const startsAt = Date.now() + this.timing.countdownMs;
    const outcome = await this.rooms.update(code, (room) =>
      rules.startCountdown(room, socket.data.identity.id, startsAt),
    );
    if (!outcome.ok || !outcome.room) return failure(outcome);
    this.broadcastRoom(outcome.room);
    clearTimeout(this.countdowns.get(code));
    const timer = setTimeout(() => {
      this.countdowns.delete(code);
      this.inFlight.track(this.openMarket(code, startsAt)).catch((error: unknown) => {
        this.logger.error({ code, error }, 'could not open the market');
      });
    }, this.timing.countdownMs);
    this.countdowns.set(code, timer);
    return { ok: true, data: null };
  }

  @SubscribeMessage('room:cancelStart')
  async cancelStart(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    if (!parse(roomEmptySchema, payload)) return badRequest(BAD_PAYLOAD);
    const code = socket.data.roomCode;
    if (!code) return NOT_IN_ROOM;
    const outcome = await this.rooms.update(code, (room) =>
      rules.cancelCountdown(room, socket.data.identity.id),
    );
    if (!outcome.ok || !outcome.room) return failure(outcome);
    // A timer on another server finds the countdown gone and does nothing.
    clearTimeout(this.countdowns.get(code));
    this.countdowns.delete(code);
    this.broadcastRoom(outcome.room);
    return { ok: true, data: null };
  }

  /**
   * The countdown ending at `startsAt` ran out. In the room's queue: create the game from the
   * seats as they are, save its snapshot, then open the market only if the seats are still the
   * same (another server may have changed them meanwhile; then try again).
   */
  private openMarket(code: string, startsAt: number): Promise<void> {
    return this.queue.run(code, async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const room = await this.rooms.get(code);
        if (room?.status !== 'countdown' || room.startsAt !== startsAt) return;
        const setup = rules.gameSetup(room);
        const created =
          setup.players.length >= PLAYERS_MIN
            ? createGame(setup.settings, setup.players, randomBytes(16).toString('hex'))
            : null;
        if (created && !created.ok) {
          this.logger.error({ code, error: created.error.code }, 'createGame refused the room');
        }
        const snapshot: GameSnapshot | null = created?.ok
          ? { gameId: randomUUID(), state: created.state, log: [] }
          : null;
        if (snapshot) await this.games.store.put(code, snapshot);

        const seats = { changed: false };
        const outcome = await this.rooms.change(code, (current) => {
          if (JSON.stringify(rules.gameSetup(current)) !== JSON.stringify(setup)) {
            seats.changed = true;
            return { ok: false, error: { code: 'conflict', message: 'The seats changed.' } };
          }
          return snapshot
            ? rules.openMarket(current, startsAt)
            : rules.abandonCountdown(current, startsAt);
        });
        if (outcome.ok && outcome.room) {
          this.broadcastRoom(outcome.room);
          if (snapshot && created?.ok) await this.publish(outcome.room, snapshot, created.events);
          return;
        }
        if (snapshot) await this.games.store.delete(code);
        if (!seats.changed) return;
      }
      this.logger.warn({ code }, 'seats kept changing; the countdown was left running');
    });
  }

  private broadcastRoom(room: rules.RoomState) {
    this.server.to(roomChannel(room.code)).emit('room:state', rules.view(room));
  }

  /** Sends every socket in the room, on every server, its own view and events. */
  private async publish(
    room: rules.RoomState,
    snapshot: GameSnapshot,
    events: readonly EngineEvent[],
    fromVersion: number | null = null,
  ) {
    const sockets = await this.server.in(roomChannel(room.code)).fetchSockets();
    for (const s of sockets) {
      const id = s.data.identity.id;
      s.emit('game:state', stateFor(snapshot, room, id));
      s.emit('game:events', eventsFor(events, fromVersion, snapshot, room, id));
    }
  }

  onApplicationShutdown() {
    for (const timer of this.countdowns.values()) clearTimeout(timer);
    this.countdowns.clear();
  }
}
