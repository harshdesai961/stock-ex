import { randomUUID } from 'node:crypto';
import { chooseAction, Rng, type Action, type PlayerView } from '@stock-ex/engine';
import type {
  Ack,
  GameEventsMessage,
  GameStateMessage,
  RoomJoined,
  SocketError,
} from '@stock-ex/shared';
import type { SocketIdentity } from '@stock-ex/shared/socket-token';
import type { Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { data, next, openRoom, send, startServer } from './support.js';

const DECISIONS = new Set<Action['type']>(['RIGHTS_OFFER', 'PRIVILEGE', 'SUSPEND']);

interface Received {
  event: string;
  json: string;
  payload: unknown;
}

/**
 * The projection-leak test (docs/GAME_SERVER_PLAN.md 7): three players play a whole game over
 * real sockets (each choosing moves from its own view, as a bot would), a spectator watches,
 * and every message every socket receives is captured and searched.
 */
describe('game: nothing secret reaches a socket', () => {
  let server: Awaited<ReturnType<typeof startServer>>;

  beforeAll(async () => {
    server = await startServer({ addressBase: 100, timing: { countdownMs: 50 } });
  });
  afterAll(async () => {
    server.disconnectAll();
    await server.stop();
  });

  /** Records every message and reply a socket receives, in order. */
  function capture(socket: Socket): Received[] {
    const log: Received[] = [];
    socket.onAny((event: string, payload: unknown) => {
      log.push({ event, json: JSON.stringify(payload), payload });
    });
    return log;
  }

  /** Plays this seat from its own views until the game ends; refusals other than stale go in `refused`. */
  function autoplay(
    socket: Socket,
    seed: string,
    received: Received[],
    refused: SocketError[],
    replies: Promise<void>[],
  ) {
    const rng = Rng.fromSeed(seed);
    const acted = new Set<number>();
    socket.on('game:state', ({ view }: GameStateMessage) => {
      if (view.phase.kind === 'GAME_OVER' || acted.has(view.version)) return;
      const action = chooseAction('easy', view, rng);
      if (!action) return;
      acted.add(view.version);
      const event = DECISIONS.has(action.type) ? 'game:decision' : 'game:action';
      const sent = send(socket, event, { actionId: randomUUID(), version: view.version, action });
      replies.push(
        sent.then((reply: Ack<unknown>) => {
          received.push({ event: `ack:${event}`, json: JSON.stringify(reply), payload: reply });
          if (!reply.ok && reply.error.engineCode !== 'STALE_VERSION') refused.push(reply.error);
        }),
      );
    });
  }

  it('plays a whole game; each socket only ever sees its own hand, and no seed or ids', async () => {
    const identities: SocketIdentity[] = [
      server.guest(),
      server.guest(),
      server.guest(),
      server.guest(),
    ];
    const [hostId, p2, p3, watcherId] = identities as [
      SocketIdentity,
      SocketIdentity,
      SocketIdentity,
      SocketIdentity,
    ];
    const host = await server.client(hostId);
    const room = await openRoom(host, { periods: 2, maxSeats: 3 });
    const code = room.room.code;
    const players = [host, await server.client(p2), await server.client(p3)];
    const watcher = await server.client(watcherId);
    const logs = new Map<Socket, Received[]>();
    for (const s of [...players, watcher]) logs.set(s, capture(s));
    for (const s of players.slice(1)) data(await send<RoomJoined>(s, 'room:join', { code }));
    data(await send<RoomJoined>(watcher, 'room:join', { code, as: 'spectator' }));

    const refused: SocketError[] = [];
    const replies: Promise<void>[] = [];
    players.forEach((s, i) => {
      autoplay(s, String(i + 1).repeat(32), logs.get(s) ?? [], refused, replies);
    });
    const over = new Promise<PlayerView>((resolve) => {
      watcher.on('game:state', ({ view }: GameStateMessage) => {
        if (view.phase.kind === 'GAME_OVER') resolve(view);
      });
    });
    const firstState = next<GameStateMessage>(watcher, 'game:state');
    data(await send(host, 'room:start'));
    await firstState;
    const final = await over;
    // The last move's reply can arrive after the final state; it is searched like the rest.
    await Promise.all(replies);

    expect(refused).toEqual([]);
    const seed = final.seed;
    expect(seed).toMatch(/^[0-9a-f]{32}$/);

    for (const [socket, log] of logs) {
      const states = log.filter((r) => r.event === 'game:state');
      expect(states.length).toBeGreaterThan(10);
      const endsAt = log.findIndex(
        (r) =>
          r.event === 'game:state' &&
          (r.payload as GameStateMessage).view.phase.kind === 'GAME_OVER',
      );
      expect(endsAt).toBeGreaterThan(-1);
      log.forEach((r, i) => {
        // No account or guest id, no generator state, ever; no seed before Game Over.
        for (const who of identities) expect(r.json).not.toContain(who.id);
        expect(r.json).not.toContain('"rng"');
        if (i < endsAt) expect(r.json).not.toContain(seed);
      });
      for (const r of states) {
        const { view } = r.payload as GameStateMessage;
        const revealed = view.phase.kind === 'PRIVILEGES' || view.phase.kind === 'SUSPENSIONS';
        for (const seat of view.players) {
          if (seat.id !== view.viewerId && !revealed) expect(seat.hand).toBeNull();
        }
        if (socket === watcher) expect(view.viewerId).toBeNull();
      }
      for (const r of log.filter((x) => x.event === 'game:events')) {
        const { events } = r.payload as GameEventsMessage;
        const viewer = (log.find((x) => x.event === 'game:state')?.payload as GameStateMessage).view
          .viewerId;
        for (const e of events) {
          if (e.type === 'PERIOD_STARTED') {
            expect(Object.keys(e.hands)).toEqual(viewer ? [viewer] : []);
          }
        }
      }
    }
  }, 60_000);
});
