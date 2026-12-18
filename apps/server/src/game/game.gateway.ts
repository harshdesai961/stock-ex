import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import {
  Inject,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { createGame, PLAYERS_MIN, projectForPlayer, Rng, type EngineEvent } from '@stock-ex/engine';
import {
  AI_DEADLINES_MS,
  aiBotResultSchema,
  aiHeadlinesResultSchema,
  bigMovers,
  botViewSchema,
  gameActionSchema,
  gameDecisionSchema,
  PERSONAS,
  redactView,
  roomEmptySchema,
  roomRematchSchema,
  templateHeadlines,
  type Ack,
  type AiBotResult,
  type GameJob,
  type GameMoveResult,
  type Headline,
  type Mover,
} from '@stock-ex/shared';
import { AiClient } from '../ai/ai-client.js';
import { HistoryService } from '../history/history.service.js';
import { MaintenanceService } from '../history/maintenance.service.js';
import { InFlight } from '../realtime/in-flight.js';
import { badRequest, type GameServer, type GameSocket } from '../realtime/socket.gateway.js';
import { BAD_PAYLOAD, failure, NOT_IN_ROOM, parse, roomChannel } from '../rooms/room.gateway.js';
import { censorChat } from '../rooms/chat-filter.js';
import * as rules from '../rooms/room-rules.js';
import { RoomStore } from '../rooms/room-store.js';
import { KeyedQueue } from '../store/keyed-queue.js';
import { GameQueue } from './game-queue.js';
import {
  AFK_LEVEL,
  aiBotMove,
  applyMove,
  applyTimer,
  botMove,
  nextTimer,
  setControl,
  type Changed,
  type Move,
  type MoveOutcome,
} from './game-rules.js';
import { GameStore, type GameClock, type GameSnapshot } from './game-store.js';
import { eventsFor, stateFor, viewerChannel } from './game-views.js';
import { GAME_TIMING, type GameTiming } from './timing.js';

const NO_GAME: Ack<never> = {
  ok: false,
  error: { code: 'conflict', message: 'No game is running in this room.' },
};

/**
 * Running a game (docs/GAME_SERVER_PLAN.md 5.1 to 5.5): the host's countdown, creating the game
 * when it runs out, players' moves, timers, bot moves, bots standing in for away players, and
 * sending every viewer its own view. The countdown, timers, bots and the away check are BullMQ
 * jobs, so they survive restarts.
 */
@WebSocketGateway()
export class GameGateway implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(GameGateway.name);
  @WebSocketServer() private readonly server!: GameServer;

  constructor(
    @Inject(RoomStore) private readonly rooms: RoomStore,
    @Inject(GameStore) private readonly games: GameStore,
    @Inject(KeyedQueue) private readonly queue: KeyedQueue,
    @Inject(GameQueue) private readonly jobs: GameQueue,
    @Inject(GAME_TIMING) private readonly timing: GameTiming,
    @Inject(InFlight) private readonly inFlight: InFlight,
    @Inject(AiClient) private readonly ai: AiClient,
    @Inject(HistoryService) private readonly history: HistoryService,
    @Inject(MaintenanceService) private readonly maintenance: MaintenanceService,
  ) {}

  /** Starts this server's worker, then puts back any job a crash may have lost. */
  onApplicationBootstrap() {
    this.jobs.start((job) => this.inFlight.track(this.runJob(job)));
    this.inFlight.track(this.recover()).catch((error: unknown) => {
      this.logger.error({ error }, 'timer recovery failed');
    });
    this.inFlight.track(this.jobs.scheduleMaintenance()).catch((error: unknown) => {
      this.logger.error({ error }, 'could not schedule the daily maintenance');
    });
  }

  /**
   * Graceful shutdown (docs/GAME_SERVER_PLAN.md 5.7), before the sockets close: refuse new
   * client events, let running jobs finish and take no more, then let the room queues drain.
   * Snapshots are already saved after every change, so another server picks the games up.
   */
  async beforeApplicationShutdown() {
    this.inFlight.stopAccepting();
    await this.jobs.close();
    await this.inFlight.drain(5000);
  }

  @SubscribeMessage('room:start')
  start(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return this.inFlight.serve(this.logger, 'room:start', () =>
      this.startCountdown(socket, payload),
    );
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
    await this.jobs.add(this.countdownJob(code, startsAt), this.timing.countdownMs);
    return { ok: true, data: null };
  }

  private countdownJob(code: string, startsAt: number): GameJob {
    const { turnMs, decisionMs, botMinMs, botMaxMs } = this.timing;
    return { kind: 'countdown', code, startsAt, turnMs, decisionMs, botMinMs, botMaxMs };
  }

  @SubscribeMessage('room:cancelStart')
  cancelStart(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return this.inFlight.serve(this.logger, 'room:cancelStart', () =>
      this.stopCountdown(socket, payload),
    );
  }

  private async stopCountdown(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    if (!parse(roomEmptySchema, payload)) return badRequest(BAD_PAYLOAD);
    const code = socket.data.roomCode;
    if (!code) return NOT_IN_ROOM;
    const stopped = { startsAt: null as number | null };
    const outcome = await this.rooms.update(code, (room) => {
      stopped.startsAt = room.startsAt;
      return rules.cancelCountdown(room, socket.data.identity.id);
    });
    if (!outcome.ok || !outcome.room) return failure(outcome);
    this.broadcastRoom(outcome.room);
    // If the job runs anyway, it finds the countdown gone and does nothing.
    if (stopped.startsAt !== null) await this.jobs.removeCountdown(code, stopped.startsAt);
    return { ok: true, data: null };
  }

  /**
   * After Game Over, host only: the same table again (a countdown, then a new game with a new
   * seed and the same seats) or back to the lobby (the old game is dropped).
   */
  @SubscribeMessage('room:rematch')
  rematch(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return this.inFlight.serve(this.logger, 'room:rematch', async () => {
      const input = parse(roomRematchSchema, payload);
      if (!input) return badRequest(BAD_PAYLOAD);
      const code = socket.data.roomCode;
      if (!code) return NOT_IN_ROOM;
      const who = socket.data.identity.id;
      if (input.mode === 'lobby') {
        const outcome = await this.rooms.update(code, (room) => rules.rematchInLobby(room, who));
        if (!outcome.ok || !outcome.room) return failure(outcome);
        await this.games.store.delete(code);
        this.broadcastRoom(outcome.room);
        return { ok: true, data: null };
      }
      const startsAt = Date.now() + this.timing.countdownMs;
      const outcome = await this.rooms.update(code, (room) =>
        rules.rematchSameTable(room, who, startsAt),
      );
      if (!outcome.ok || !outcome.room) return failure(outcome);
      this.broadcastRoom(outcome.room);
      await this.jobs.add(this.countdownJob(code, startsAt), this.timing.countdownMs);
      return { ok: true, data: null };
    });
  }

  /** A trading turn: buy, sell, pass or play a windfall. */
  @SubscribeMessage('game:action')
  action(socket: GameSocket, payload: unknown): Promise<Ack<GameMoveResult>> {
    return this.inFlight.serve(this.logger, 'game:action', () => {
      const input = parse(gameActionSchema, payload);
      return input ? this.move(socket, input) : Promise.resolve(badRequest(BAD_PAYLOAD));
    });
  }

  /** A rights offer answer, a Chairman/Director withdrawal, or Share Suspended. */
  @SubscribeMessage('game:decision')
  decision(socket: GameSocket, payload: unknown): Promise<Ack<GameMoveResult>> {
    return this.inFlight.serve(this.logger, 'game:decision', () => {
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
      const saved = await this.games.store.change<Changed>(code, (snapshot) => {
        const outcome = applyMove(snapshot, memberId, move, Date.now());
        return outcome.ok ? { ok: true, value: outcome.snapshot, result: outcome } : outcome;
      });
      if (!saved.ok) return { ok: false, error: saved.error };
      if (!saved.result.resend) await this.afterChange(room, saved.result);
      return { ok: true, data: saved.result.reply };
    });
  }

  /** Your own seat back from the bot that played it while you were away or idle (G3, G4). */
  @SubscribeMessage('game:takeBackControl')
  takeBackControl(socket: GameSocket, payload: unknown): Promise<Ack<null>> {
    return this.inFlight.serve(this.logger, 'game:takeBackControl', async () => {
      if (!parse(roomEmptySchema, payload)) return badRequest(BAD_PAYLOAD);
      const code = socket.data.roomCode;
      if (!code) return NOT_IN_ROOM;
      return this.queue.run(code, async () => {
        const room = await this.rooms.get(code);
        if (room?.status !== 'playing') return NO_GAME;
        const memberId = rules.viewerOf(room, socket.data.identity.id);
        if (!memberId) {
          return { ok: false, error: { code: 'forbidden', message: 'Only players have a seat.' } };
        }
        await this.changeControl(room, memberId, 'human');
        return { ok: true, data: null };
      });
    });
  }

  /**
   * In the room's queue: saves a seat's new controller, tells everyone, and (for a bot taking
   * over a seat being waited on) schedules its move. Nothing happens if the seat is already so.
   */
  private async changeControl(
    room: rules.RoomState,
    memberId: string,
    control: 'human' | 'afk',
  ): Promise<void> {
    const saved = await this.games.store.change<GameSnapshot>(room.code, (snapshot) => {
      const next = setControl(snapshot, memberId, control);
      return next
        ? { ok: true, value: next, result: next }
        : { ok: false, error: { code: 'conflict', message: 'Nothing to change.' } };
    });
    if (!saved.ok) return;
    this.publish(room, saved.result, [], null);
    await this.schedule(room.code, saved.result);
  }

  /** The `afk` job: if the player is still away since then, a bot takes the seat (G2, G3). */
  private afk(job: GameJob & { kind: 'afk' }): Promise<void> {
    return this.queue.run(job.code, async () => {
      const room = await this.rooms.get(job.code);
      if (room?.status !== 'playing') return;
      const member = room.members.find((m) => m.memberId === job.memberId);
      if (!member || member.connected || member.awaySince !== job.since) return;
      await this.changeControl(room, job.memberId, 'afk');
    });
  }

  private runJob(job: GameJob): Promise<void> {
    switch (job.kind) {
      case 'countdown':
        return this.openMarket(job);
      case 'timeout':
        return this.serverMove(job.code, job.version, 'timer', (snapshot, _room, now) =>
          applyTimer(snapshot, job.version, now),
        ).then(() => undefined);
      case 'bot':
        return this.botTurn(job);
      case 'afk':
        return this.afk(job);
      case 'persist':
        return this.history.persist(job.gameId);
      case 'maintenance':
        return this.maintenance.run().then(() => undefined);
    }
  }

  /**
   * A bot's move. An AI bot (level `llm`) first asks the worker, outside the room's queue so a
   * slow model never holds up the table; the answer is then applied in the queue at the same
   * version, like any move. With AI off, or no usable answer in time, it plays as Hard (A9).
   */
  private async botTurn(job: GameJob & { kind: 'bot' }): Promise<void> {
    const proposal = await this.aiProposal(job);
    const played = { thought: null as string | null };
    const saved = await this.serverMove(job.code, job.version, 'bot', (snapshot, room, now) => {
      const seat = snapshot.seats.find((s) => s.memberId === job.playerId);
      // The owner took the seat back after this job was set: nothing to do.
      if (seat?.control === 'human') return null;
      const level = seat?.control === 'afk' ? AFK_LEVEL : rules.botLevelOf(room, job.playerId);
      if (!level)
        return { ok: false, error: { code: 'not_found', message: 'That seat has no bot.' } };
      if (level !== 'llm') return botMove(snapshot, job.playerId, level, now);
      const { outcome, proposed } = aiBotMove(
        snapshot,
        job.playerId,
        proposal?.action ?? null,
        now,
      );
      if (proposal?.source === 'model' && !proposed) {
        this.logger.warn({ code: job.code, version: job.version }, 'engine refused an AI move');
      }
      played.thought = proposed ? (proposal?.thought ?? null) : null;
      return outcome;
    });
    if (saved && played.thought) {
      // Untrusted model text (OWASP LLM05): filtered like chat, rendered as plain text.
      this.server.to(roomChannel(job.code)).emit('game:botThought', {
        playerId: job.playerId,
        version: saved.snapshot.state.version,
        thought: censorChat(played.thought),
      });
    }
  }

  /** The worker's move for an AI bot's seat, from that seat's redacted view; null otherwise. */
  private async aiProposal(job: GameJob & { kind: 'bot' }): Promise<AiBotResult | null> {
    if (!this.ai.enabled) return null;
    const [room, snapshot] = await Promise.all([
      this.rooms.get(job.code),
      this.games.get(job.code),
    ]);
    if (room?.status !== 'playing' || snapshot?.state.version !== job.version) return null;
    const seat = snapshot.seats.find((s) => s.memberId === job.playerId);
    if (seat?.control !== 'bot' || rules.botLevelOf(room, job.playerId) !== 'llm') return null;
    // No names, member ids or chat reach the worker (spec 9.2); checked here before it leaves.
    const view = botViewSchema.safeParse(
      redactView(projectForPlayer(snapshot.state, job.playerId)),
    );
    if (!view.success) {
      this.logger.error({ code: job.code }, 'a bot view failed redaction; playing as Hard');
      return null;
    }
    const index = snapshot.state.players.findIndex((p) => p.id === job.playerId);
    return this.ai.run(
      {
        kind: 'bot',
        code: job.code,
        version: job.version,
        persona: PERSONAS[index % PERSONAS.length] ?? 'cautious',
        view: view.data,
      },
      aiBotResultSchema,
      AI_DEADLINES_MS.bot,
    );
  }

  /**
   * A timer or bot move for the game at `version`, in the room's queue. A job for an older
   * version does nothing: the newer state has its own jobs, and so does a rule that returns
   * null. A refused bot move is logged and the timer's default applies instead. Returns the
   * saved change, if there was one.
   */
  private serverMove(
    code: string,
    version: number,
    what: 'timer' | 'bot',
    rule: (snapshot: GameSnapshot, room: rules.RoomState, now: number) => MoveOutcome | null,
  ): Promise<Changed | null> {
    return this.queue.run(code, async () => {
      const room = await this.rooms.get(code);
      if (room?.status !== 'playing') return null;
      const seen = { stale: false };
      const saved = await this.games.store.change<Changed>(code, (snapshot) => {
        if (snapshot.state.version !== version) {
          seen.stale = true;
          return { ok: false, error: { code: 'conflict', message: 'The game moved on.' } };
        }
        const outcome = rule(snapshot, room, Date.now());
        if (!outcome) {
          seen.stale = true;
          return { ok: false, error: { code: 'conflict', message: 'Nothing to do.' } };
        }
        return outcome.ok ? { ok: true, value: outcome.snapshot, result: outcome } : outcome;
      });
      if (saved.ok) {
        await this.afterChange(room, saved.result);
        return saved.result;
      }
      if (!seen.stale) this.logger.warn({ code, version, error: saved.error }, `${what} refused`);
      return null;
    });
  }

  /**
   * The countdown ran out. In the room's queue: create the game from the seats as they are,
   * save its snapshot, then open the market only if the seats are still the same (another
   * server may have changed them meanwhile; then try again).
   */
  private openMarket(job: GameJob & { kind: 'countdown' }): Promise<void> {
    const { code, startsAt } = job;
    return this.queue.run(code, async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const room = await this.rooms.get(code);
        if (room?.status !== 'countdown' || room.startsAt !== startsAt) return;
        const setup = rules.gameSetup(room);
        const connected = new Set(room.members.filter((m) => m.connected).map((m) => m.memberId));
        const created =
          setup.players.length >= PLAYERS_MIN
            ? createGame(setup.settings, setup.players, randomBytes(16).toString('hex'))
            : null;
        if (created && !created.ok) {
          this.logger.error({ code, error: created.error.code }, 'createGame refused the room');
        }
        const clock: GameClock = {
          turnMs: job.turnMs ?? room.settings.turnSeconds * 1000,
          decisionMs: job.decisionMs,
          botMinMs: job.botMinMs,
          botMaxMs: Math.max(job.botMinMs, job.botMaxMs),
        };
        const snapshot: GameSnapshot | null = created?.ok
          ? {
              gameId: randomUUID(),
              startedAt: Date.now(),
              state: created.state,
              log: [],
              recent: [],
              clock,
              timer: nextTimer(null, null, created.state, { clock }, Date.now()),
              // Someone already gone when the market opens starts with a bot in their seat.
              seats: setup.players.map((p) => ({
                memberId: p.id,
                control: p.isBot ? 'bot' : connected.has(p.id) ? 'human' : 'afk',
                rng: Rng.fromSeed(randomBytes(16).toString('hex')).snapshot(),
                idle: 0,
              })),
            }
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
          if (snapshot && created?.ok) {
            this.publish(outcome.room, snapshot, created.events, null);
            await this.schedule(code, snapshot);
          }
          return;
        }
        if (snapshot) await this.games.store.delete(code);
        if (!seats.changed) return;
      }
      this.logger.warn({ code }, 'seats kept changing; the countdown was left running');
    });
  }

  private async afterChange(room: rules.RoomState, changed: Changed) {
    this.publish(room, changed.snapshot, changed.events, changed.fromVersion);
    this.headlines(room.code, changed);
    if (changed.snapshot.state.phase.kind === 'GAME_OVER') {
      // In the room's queue already. The snapshot (with the seed) stays until the room expires.
      const finished = await this.rooms.change(room.code, rules.finish);
      if (finished.ok && finished.room) this.broadcastRoom(finished.room);
      // Match history (docs/PERSISTENCE_PLAN.md 5.1); boot recovery retries if Redis fails here.
      await this.history.recordFinished(room, changed.snapshot).catch((error: unknown) => {
        this.logger.error({ code: room.code, error }, 'could not queue the finished game');
      });
      return;
    }
    // The move is saved; if Redis can't take the jobs now, recovery or the next move will.
    await this.schedule(room.code, changed.snapshot).catch((error: unknown) => {
      this.logger.error({ code: room.code, error }, 'could not schedule game jobs');
    });
  }

  /**
   * The timer for the current wait, plus a delayed move for every seat being waited on that a
   * bot plays, as a member or standing in for its owner (G6).
   */
  private async schedule(code: string, snapshot: GameSnapshot) {
    const { timer, state, clock, seats } = snapshot;
    if (!timer) return;
    const version = state.version;
    await this.jobs.add({ kind: 'timeout', code, version }, timer.deadline - Date.now());
    for (const playerId of timer.playerIds) {
      const seat = seats.find((s) => s.memberId === playerId);
      if (!seat || seat.control === 'human') continue;
      const delay = randomInt(clock.botMinMs, clock.botMaxMs + 1);
      await this.jobs.add({ kind: 'bot', code, version, playerId }, delay);
    }
  }

  /**
   * On boot: jobs live in Redis and survive restarts, but a crash between saving a change and
   * adding its jobs would lose them. Re-adding is safe (job ids are fixed), so every live game,
   * away player and countdown gets its jobs again; a deadline already past fires straight away.
   */
  private async recover() {
    for (const code of await this.games.store.ids()) {
      const [room, snapshot] = await Promise.all([this.rooms.get(code), this.games.get(code)]);
      // A finished game whose record a crash may have lost: recording again is a no-op if not.
      if (room?.status === 'finished' && snapshot) {
        await this.history.recordFinished(room, snapshot);
        continue;
      }
      if (room?.status !== 'playing' || !snapshot) continue;
      await this.schedule(code, snapshot);
      for (const m of room.members) {
        if (m.role !== 'player' || m.connected || m.awaySince === null) continue;
        const job: GameJob = { kind: 'afk', code, memberId: m.memberId, since: m.awaySince };
        await this.jobs.add(job, m.awaySince + this.timing.graceMs - Date.now());
      }
    }
    for (const gameId of await this.history.pending()) {
      await this.jobs.add({ kind: 'persist', gameId }, 0);
    }
    for (const code of await this.rooms.ids()) {
      const room = await this.rooms.get(code);
      if (room?.status === 'countdown' && room.startsAt !== null) {
        await this.jobs.add(this.countdownJob(code, room.startsAt), room.startsAt - Date.now());
      }
    }
  }

  /**
   * After a reveal (FEATURE_AI): template headlines for the big movers at once, then the
   * worker's, if they arrive in time (spec 9.2, A10). Never waits: the room's queue moves on.
   */
  private headlines(code: string, changed: Changed) {
    if (!this.ai.enabled) return;
    const settled = changed.events.find((e) => e.type === 'PRICES_SETTLED');
    if (!settled) return;
    const next = changed.events.find((e) => e.type === 'PERIOD_STARTED');
    const period = next ? next.period - 1 : changed.snapshot.state.period;
    const movers = bigMovers(settled.changes);
    if (movers.length === 0) return;
    const to = this.server.to(roomChannel(code));
    to.emit('game:headlines', {
      period,
      items: templateHeadlines(movers, period),
      source: 'template',
    });
    this.inFlight
      .track(this.modelHeadlines(code, period, movers))
      .then((items) => {
        if (items) to.emit('game:headlines', { period, items, source: 'model' });
      })
      .catch(() => undefined);
  }

  private async modelHeadlines(
    code: string,
    period: number,
    movers: Mover[],
  ): Promise<Headline[] | null> {
    const result = await this.ai.run(
      { kind: 'headlines', code, period, movers },
      aiHeadlinesResultSchema,
      AI_DEADLINES_MS.headlines,
    );
    if (result?.source !== 'model') return null;
    return result.items.map((h) => ({ companyId: h.companyId, text: censorChat(h.text) }));
  }

  private broadcastRoom(room: rules.RoomState) {
    this.server.to(roomChannel(room.code)).emit('room:state', rules.view(room));
  }

  /**
   * Sends each viewer (every seat, and the spectators) its own view, timer and events, through
   * its viewer channel, on every server. One projection per viewer, not per socket, and no
   * round trip to the other servers (`fetchSockets` would wait on a server that has gone).
   */
  private publish(
    room: rules.RoomState,
    snapshot: GameSnapshot,
    events: readonly EngineEvent[],
    fromVersion: number | null,
  ) {
    const viewers = [...snapshot.state.players.map((p) => p.id), null];
    for (const viewer of viewers) {
      const to = this.server.to(viewerChannel(room.code, viewer));
      to.emit('game:state', stateFor(snapshot, viewer));
      if (events.length > 0)
        to.emit('game:events', eventsFor(events, fromVersion, snapshot, viewer));
    }
  }
}
