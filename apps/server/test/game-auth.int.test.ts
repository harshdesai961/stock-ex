import { randomUUID } from 'node:crypto';
import { chooseAction, Rng, type PlayerView } from '@stock-ex/engine';
import type { GameMoveResult, GameStateMessage, RoomJoined } from '@stock-ex/shared';
import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { data, next, openRoom, send, startServer } from './support.js';

// Who may move, over real sockets (docs/GAME_SERVER_PLAN.md 7: authorization).
describe('game moves: authorization and resends', () => {
  let server: Awaited<ReturnType<typeof startServer>>;

  beforeAll(async () => {
    server = await startServer({ addressBase: 0, timing: { countdownMs: 50 } });
  });
  afterEach(() => {
    server.disconnectAll();
  });
  afterAll(async () => {
    await server.stop();
  });

  /** Two players and a spectator in a started game, each with their first view. */
  async function started() {
    const a = await server.client();
    const room = await openRoom(a, { periods: 1 });
    const b = await server.client();
    data(await send<RoomJoined>(b, 'room:join', { code: room.room.code }));
    const watcher = await server.client();
    data(await send<RoomJoined>(watcher, 'room:join', { code: room.room.code, as: 'spectator' }));
    const views = [a, b, watcher].map((s) => next<GameStateMessage>(s, 'game:state'));
    data(await send(a, 'room:start'));
    const [va, vb] = await Promise.all(views);
    if (!va || !vb) throw new Error('no views');
    const toMove = va.view.waiting?.playerIds[0] === va.view.viewerId;
    const mover: { socket: Socket; view: PlayerView } = toMove
      ? { socket: a, view: va.view }
      : { socket: b, view: vb.view };
    const other = toMove ? b : a;
    const action = chooseAction('easy', mover.view, Rng.fromSeed('ab'.repeat(16)));
    if (!action) throw new Error('no legal first move');
    return { mover, other, watcher, action, version: mover.view.version };
  }

  const move = (action: unknown, version: number, actionId = randomUUID()) => ({
    actionId,
    version,
    action,
  });

  it('refuses spectators, the wrong player, stale versions and named players', async () => {
    const { mover, other, watcher, action, version } = await started();
    expect(await send(watcher, 'game:action', move(action, version))).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    expect(await send(other, 'game:action', move(action, version))).toMatchObject({
      ok: false,
      error: { code: 'forbidden', engineCode: 'NOT_YOUR_TURN' },
    });
    expect(await send(mover.socket, 'game:action', move(action, version + 5))).toMatchObject({
      ok: false,
      error: { code: 'conflict', engineCode: 'STALE_VERSION' },
    });
    // There is no way to name a player: an extra field is a malformed message.
    expect(
      await send(other, 'game:action', { ...move(action, version), playerId: mover.view.viewerId }),
    ).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(
      await send(mover.socket, 'game:decision', move({ type: 'PASS' }, version)),
    ).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(await send(mover.socket, 'game:action', { nonsense: true })).toMatchObject({
      ok: false,
      error: { code: 'bad_request' },
    });
  });

  it('applies a move once, however often it is resent, and tells everyone once', async () => {
    const { mover, other, action, version } = await started();
    const event =
      action.type === 'RIGHTS_OFFER' || action.type === 'PRIVILEGE' || action.type === 'SUSPEND'
        ? 'game:decision'
        : 'game:action';
    let updates = 0;
    other.on('game:state', () => (updates += 1));
    const payload = move(action, version);
    const replies = await Promise.all(
      Array.from({ length: 5 }, () => send<GameMoveResult>(mover.socket, event, payload)),
    );
    expect(replies.map((r) => (r.ok ? r.data.version : r.error.code))).toEqual(
      Array.from({ length: 5 }, () => version + 1),
    );
    const late = data(await send<GameMoveResult>(mover.socket, event, payload));
    expect(late.version).toBe(version + 1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(updates).toBe(1);
  });

  it('refuses moves when no game is running', async () => {
    const host = await server.client();
    await openRoom(host);
    expect(await send(host, 'game:action', move({ type: 'PASS' }, 0))).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  });
});
