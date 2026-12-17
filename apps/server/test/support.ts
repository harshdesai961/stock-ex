import type { INestApplication } from '@nestjs/common';
import type { Ack, RoomJoined } from '@stock-ex/shared';
import { loadRootEnv, parseEnv, serverEnvSchema, type ServerEnv } from '@stock-ex/shared/env';
import { newGuestId, signSocketToken, type SocketIdentity } from '@stock-ex/shared/socket-token';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { io, type Socket } from 'socket.io-client';
import type { AppOptions } from '../src/app.module.js';
import { createApp } from '../src/bootstrap.js';

/** One game server on a random port, as behind a proxy, plus helpers to drive real clients. */
export async function startServer(
  options: AppOptions & { addressBase: number; env?: Partial<ServerEnv> },
) {
  loadRootEnv();
  const env: ServerEnv = parseEnv('server-test', serverEnvSchema);
  const redis = new Redis(env.REDIS_URL);
  const keys = await redis.keys('stockex:rl:*');
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  const app: INestApplication = await createApp(
    { ...env, TRUST_PROXY: true, ...options.env },
    pino({ level: 'silent' }),
    options,
  );
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();
  const open: Socket[] = [];
  let count = 0;

  const guest = (): SocketIdentity => ({
    kind: 'guest',
    id: newGuestId(),
    name: `T${options.addressBase}x${++count}`.slice(0, 10),
  });

  /** Connects as `who`; each client gets its own documentation-range address (RFC 5737). */
  async function client(who: SocketIdentity = guest()): Promise<Socket> {
    const token = await signSocketToken(who, env.SOCKET_TOKEN_SECRET);
    const socket = io(url, {
      transports: ['websocket'],
      auth: { token },
      extraHeaders: {
        origin: new URL(env.WEB_URL).origin,
        'x-forwarded-for': `192.0.2.${((options.addressBase + ++count) % 250) + 1}`,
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

  return {
    app,
    url,
    env,
    guest,
    client,
    /** Disconnects every client opened so far. */
    disconnectAll() {
      for (const socket of open.splice(0)) socket.disconnect();
    },
    async stop() {
      await app.close();
    },
  };
}

export const send = <T>(socket: Socket, event: string, payload: unknown = {}) =>
  socket.timeout(3000).emitWithAck(event, payload) as Promise<Ack<T>>;

export function data<T>(reply: Ack<T>): T {
  if (!reply.ok) throw new Error(`${reply.error.code}: ${reply.error.message}`);
  return reply.data;
}

export const next = <T>(socket: Socket, event: string) =>
  new Promise<T>((resolve) => {
    socket.once(event, resolve);
  });

/** Opens a room with `settings` and seats the host. */
export async function openRoom(host: Socket, settings: Record<string, unknown> = {}) {
  return data(await send<RoomJoined>(host, 'room:create', { settings }));
}
