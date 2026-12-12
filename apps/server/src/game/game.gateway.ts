import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { createGame, PLAYERS_MIN, type EngineEvent } from '@stock-ex/engine';
import {
  gameActionSchema,
  gameDecisionSchema,
  roomEmptySchema,
  type Ack,
  type GameMoveResult,
} from '@stock-ex/shared';
import { guarded } from '../realtime/guard.js';
import { InFlight } from '../realtime/in-flight.js';
import { badRequest, type GameServer, type GameSocket } from '../realtime/socket.gateway.js';
import { BAD_PAYLOAD, failure, NOT_IN_ROOM, parse, roomChannel } from '../rooms/room.gateway.js';
import * as rules from '../rooms/room-rules.js';
import { RoomStore } from '../rooms/room-store.js';
import { KeyedQueue } from '../store/keyed-queue.js';
import { applyMove, type Move, type MoveOutcome } from './game-rules.js';
import { GameStore, type GameSnapshot } from './game-store.js';
import { eventsFor, stateFor, viewerChannel } from './game-views.js';
import { GAME_TIMING, type GameTiming } from './timing.js';

const NO_GAME: Ack<never> = {
  ok: false,
  error: { code: 'conflict', message: 'No game is running in this room.' },
};

/**
 * Running a game (docs/GAME_SERVER_PLAN.md 5.1 to 5.3): the host's countdown, creating the game
 * when it runs out, players' moves, and sending every socket its own view. The countdown is an
 * in-process timer for now; BullMQ jobs replace it, with restart recovery, in M2 PR 5.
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
  start(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return guarded(this.logger, 'room:start', () => this.startCountdown(socket, payload));
  }

  private async startCountdown(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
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
  cancelStart(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return guarded(this.logger, 'room:cancelStart', () => this.stopCountdown(socket, payload));
  }

  private async stopCountdown(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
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

  /** A trading turn: buy, sell, pass or play a windfall. */
  @SubscribeMessage('game:action')
  action(socket: GameSocket, payload: unknown): Promise<Ack<GameMoveResult>> {
    return guarded(this.logger, 'game:action', () => {
      const input = parse(gameActionSchema, payload);
      return input ? this.move(socket, input) : Promise.resolve(badRequest(BAD_PAYLOAD));
    });
  }

  /** A rights offer answer, a Chairman/Director withdrawal, or Share Suspended. */
  @SubscribeMessage('game:decision')
  decision(socket: GameSocket, payload: unknown): Promise<Ack<GameMoveResult>> {
    return guarded(this.logger, 'game:decision', () => {
      const input = parse(gameDecisionSchema, payload);
      return input ? this.move(socket, input) : Promise.resolve(badRequest(BAD_PAYLOAD));
    });
  }

  /**
   * In the room's queue: who is moving comes from the socket's identity and seat, the engine
   * applies the move, the snapshot is saved (compare-and-set), then everyone gets their view.
   */
  private move(socket: GameSocket, move: Move): Promise<Ack<GameMoveResult>> {
    const code = socket.data.roomCode;
    if (!code) return Promise.resolve(NOT_IN_ROOM);
    return this.queue.run(code, async () => {
      const room = await this.rooms.get(code);
      if (room?.status !== 'playing') return NO_GAME;
      const memberId = rules.viewerOf(room, socket.data.identity.id);
      const saved = await this.games.store.change<MoveOutcome & { ok: true }>(code, (snapshot) => {
        const outcome = applyMove(snapshot, memberId, move);
        return outcome.ok ? { ok: true, value: outcome.snapshot, result: outcome } : outcome;
      });
      if (!saved.ok) return { ok: false, error: saved.error };
      const { snapshot, events, fromVersion, reply, resend } = saved.result;
      if (!resend) this.publish(room, snapshot, events, fromVersion);
      return { ok: true, data: reply };
    });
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
          ? { gameId: randomUUID(), state: created.state, log: [], recent: [] }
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
          if (snapshot && created?.ok) this.publish(outcome.room, snapshot, created.events);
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

  /**
   * Sends each viewer (every seat, and the spectators) its own view and events, through its
   * viewer channel, on every server. One projection per viewer, not per socket, and no
   * round trip to the other servers (`fetchSockets` would wait on a server that has gone).
   */
  private publish(
    room: rules.RoomState,
    snapshot: GameSnapshot,
    events: readonly EngineEvent[],
    fromVersion: number | null = null,
  ) {
    const viewers = [...snapshot.state.players.map((p) => p.id), null];
    for (const viewer of viewers) {
      const to = this.server.to(viewerChannel(room.code, viewer));
      to.emit('game:state', stateFor(snapshot, viewer));
      to.emit('game:events', eventsFor(events, fromVersion, snapshot, viewer));
    }
  }

  onApplicationShutdown() {
    for (const timer of this.countdowns.values()) clearTimeout(timer);
    this.countdowns.clear();
  }
}
