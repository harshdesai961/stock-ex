import type { INestApplication } from '@nestjs/common';
import type {
  Ack,
  GameEventsMessage,
  GameStateMessage,
  RoomJoined,
  RoomView,
} from '@stock-ex/shared';
import { loadRootEnv, parseEnv, serverEnvSchema, type ServerEnv } from '@stock-ex/shared/env';
import { newGuestId, signSocketToken, type SocketIdentity } from '@stock-ex/shared/socket-token';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap.js';

const COUNTDOWN_MS = 100;

// Starting a game end to end: real server, real Redis, a short countdown injected through DI.
describe('game start', () => {
  let app: INestApplication;
  let env: ServerEnv;
  let baseUrl: string;
  const open: Socket[] = [];
  let names = 0;

  beforeAll(async () => {
    loadRootEnv();
    env = parseEnv('server-test', serverEnvSchema);
    const redis = new Redis(env.REDIS_URL);
    const keys = await redis.keys('stockex:rl:*');
    if (keys.length > 0) await redis.del(...keys);
    await redis.quit();
    app = await createApp({ ...env, TRUST_PROXY: true }, pino({ level: 'silent' }), {
      timing: { countdownMs: COUNTDOWN_MS },
    });
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterEach(() => {
    for (const socket of open.splice(0)) socket.disconnect();
  });

  afterAll(async () => {
    // Let the last disconnect handlers finish broadcasting before Redis closes. Shutdown that
    // drains handlers itself comes with graceful shutdown in M2 PR 7.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await app.close();
  });

  const guest = (): SocketIdentity => ({ kind: 'guest', id: newGuestId(), name: `G${++names}` });

  async function client(who: SocketIdentity = guest()): Promise<Socket> {
    const token = await signSocketToken(who, env.SOCKET_TOKEN_SECRET);
    const socket = io(baseUrl, {
      transports: ['websocket'],
      auth: { token },
      // 203.0.113.0/24 is reserved for documentation (RFC 5737).
      extraHeaders: {
        origin: new URL(env.WEB_URL).origin,
        'x-forwarded-for': `203.0.113.${(names % 250) + 1}`,
      },
      reconnection: false,
      forceNew: true,
    });
    open.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    return socket;
  }

  const send = <T>(socket: Socket, event: string, payload: unknown = {}) =>
    socket.timeout(3000).emitWithAck(event, payload) as Promise<Ack<T>>;

  function data<T>(reply: Ack<T>): T {
    if (!reply.ok) throw new Error(`${reply.error.code}: ${reply.error.message}`);
    return reply.data;
  }

  const next = <T>(socket: Socket, event: string) =>
    new Promise<T>((resolve) => {
      socket.once(event, resolve);
    });

  /** Host and one more player seated, plus a bot and a spectator. */
  async function table() {
    const host = await client();
    const created = data(await send<RoomJoined>(host, 'room:create', { settings: {} }));
    const code = created.room.code;
    const player = await client();
    const joined = data(await send<RoomJoined>(player, 'room:join', { code }));
    data(await send(host, 'room:addBot', { level: 'easy' }));
    const watcher = await client();
    data(await send<RoomJoined>(watcher, 'room:join', { code, as: 'spectator' }));
    return {
      host,
      player,
      watcher,
      code,
      hostId: created.you.memberId,
      playerId: joined.you.memberId,
    };
  }

  it('counts down, then sends each socket only its own hand', async () => {
    const { host, player, watcher, hostId, playerId } = await table();
    const states = [host, player, watcher].map((s) => next<GameStateMessage>(s, 'game:state'));
    const events = [host, player, watcher].map((s) => next<GameEventsMessage>(s, 'game:events'));
    const counting = next<RoomView>(player, 'room:state');
    data(await send(host, 'room:start'));
    expect((await counting).status).toBe('countdown');

    const [hostView, playerView, watcherView] = (await Promise.all(states)).map((s) => s.view);
    expect(hostView?.viewerId).toBe(hostId);
    expect(playerView?.viewerId).toBe(playerId);
    expect(watcherView?.viewerId).toBeNull();
    for (const view of [hostView, playerView, watcherView]) {
      expect(view?.seed).toBeNull();
      expect(view?.players).toHaveLength(3);
      // Exactly one hand is visible: the viewer's own (none for the spectator).
      const visible = view?.players.filter((p) => p.hand !== null).map((p) => p.id);
      expect(visible).toEqual(view?.viewerId ? [view.viewerId] : []);
    }

    const [hostEvents, , watcherEvents] = await Promise.all(events);
    expect(hostEvents?.fromVersion).toBeNull();
    const dealt = (batch: GameEventsMessage | undefined) =>
      batch?.events.find((e) => e.type === 'PERIOD_STARTED');
    const handsOf = (batch: GameEventsMessage | undefined) => {
      const event = dealt(batch);
      return event?.type === 'PERIOD_STARTED' ? Object.keys(event.hands) : null;
    };
    expect(handsOf(hostEvents)).toEqual([hostId]);
    expect(handsOf(watcherEvents)).toEqual([]);
  });

  it('lets only the host start or stop, and a stopped countdown never deals', async () => {
    const { host, player } = await table();
    expect(await send(player, 'room:start')).toMatchObject({ error: { code: 'forbidden' } });
    data(await send(host, 'room:start'));
    expect(await send(player, 'room:cancelStart')).toMatchObject({
      error: { code: 'forbidden' },
    });
    const back = next<RoomView>(player, 'room:state');
    data(await send(host, 'room:cancelStart'));
    expect(await back).toMatchObject({ status: 'lobby', startsAt: null });
    let dealt = false;
    player.on('game:state', () => (dealt = true));
    await new Promise((resolve) => setTimeout(resolve, COUNTDOWN_MS * 3));
    expect(dealt).toBe(false);
  });

  it('gives a refreshed tab the game where it is', async () => {
    const who = guest();
    const host = await client();
    const created = data(await send<RoomJoined>(host, 'room:create', { settings: {} }));
    const first = await client(who);
    const joined = data(await send<RoomJoined>(first, 'room:join', { code: created.room.code }));
    const started = next<GameStateMessage>(first, 'game:state');
    data(await send(host, 'room:start'));
    const before = (await started).view;
    first.disconnect();

    const second = await client(who);
    const resumed = next<GameStateMessage>(second, 'game:state');
    const again = data(await send<RoomJoined>(second, 'room:join', { code: created.room.code }));
    expect(again.you.memberId).toBe(joined.you.memberId);
    expect(again.room.status).toBe('playing');
    const view = (await resumed).view;
    expect(view.viewerId).toBe(joined.you.memberId);
    expect(view.players.find((p) => p.id === view.viewerId)?.hand).toEqual(
      before.players.find((p) => p.id === before.viewerId)?.hand,
    );
  });

  it('lets newcomers only watch once the market is open', async () => {
    const { host, code } = await table();
    const started = next<GameStateMessage>(host, 'game:state');
    data(await send(host, 'room:start'));
    await started;
    const late = await client();
    expect(await send(late, 'room:join', { code })).toMatchObject({
      error: { code: 'conflict' },
    });
    const watching = next<GameStateMessage>(late, 'game:state');
    data(await send<RoomJoined>(late, 'room:join', { code, as: 'spectator' }));
    expect((await watching).view.viewerId).toBeNull();
  });
});
