import type { GameStateMessage, RoomJoined, RoomView } from '@stock-ex/shared';
import type { SocketIdentity } from '@stock-ex/shared/socket-token';
import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { data, next, openRoom, send, startServer } from './support.js';

// Long turns so only the presence rules move the game; a short grace period (G2).
const TIMING = {
  countdownMs: 50,
  turnMs: 20_000,
  decisionMs: 20_000,
  graceMs: 300,
  botMinMs: 5,
  botMaxMs: 20,
};

function stateWhere(socket: Socket, test: (message: GameStateMessage) => boolean) {
  return new Promise<GameStateMessage>((resolve) => {
    const listener = (message: GameStateMessage) => {
      if (!test(message)) return;
      socket.off('game:state', listener);
      resolve(message);
    };
    socket.on('game:state', listener);
  });
}

/** Who plays seat `id`, from a game:state. */
const controlOf = (message: GameStateMessage, id: string) =>
  new Map(Object.entries(message.control)).get(id);

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Presence (docs/GAME_SERVER_PLAN.md 5.5): the grace period, AFK seats, leaving mid-game and
// taking back control.
describe('game presence', () => {
  let server: Awaited<ReturnType<typeof startServer>>;

  beforeAll(async () => {
    server = await startServer({ addressBase: 60, timing: TIMING });
  });
  afterEach(() => {
    server.disconnectAll();
  });
  afterAll(async () => {
    await server.stop();
  });

  /** Host A and player B (whose identity is returned) in a running game. */
  async function twoPlayerGame() {
    const a = await server.client();
    const room = await openRoom(a, { periods: 1 });
    const bWho: SocketIdentity = server.guest();
    const b = await server.client(bWho);
    const bJoined = data(await send<RoomJoined>(b, 'room:join', { code: room.room.code }));
    const first = next<GameStateMessage>(a, 'game:state');
    data(await send(a, 'room:start'));
    const opened = await first;
    return { a, b, bWho, code: room.room.code, bId: bJoined.you.memberId, opened };
  }

  it('keeps the seat for a player back within the grace period', async () => {
    const { a, b, bWho, code, bId } = await twoPlayerGame();
    const away = next<RoomView>(a, 'room:state');
    b.disconnect();
    expect((await away).seats[1]).toMatchObject({ memberId: bId, connected: false });

    const again = await server.client(bWho);
    const rejoined = next<GameStateMessage>(again, 'game:state');
    data(await send<RoomJoined>(again, 'room:join', { code }));
    expect(controlOf(await rejoined, bId)).toBe('human');
    await pause(TIMING.graceMs * 2);
    // The late away check found them back and changed nothing.
    const now = next<GameStateMessage>(again, 'game:state');
    data(await send<RoomJoined>(again, 'room:join', { code }));
    expect(controlOf(await now, bId)).toBe('human');
  });

  it('hands the seat to a bot after the grace period, which plays it; then gives it back', async () => {
    const { a, bWho, b, code, bId, opened } = await twoPlayerGame();
    const handed = stateWhere(a, (m) => controlOf(m, bId) === 'afk');
    b.disconnect();
    expect((await handed).view.version).toBe(opened.view.version);

    // A passes when it's their turn; then the bot plays B's turn well before the 20 s timer.
    const bTurnPlayed = stateWhere(
      a,
      (m) => m.view.version > opened.view.version && m.view.waiting?.playerIds[0] !== bId,
    );
    if (opened.view.waiting?.playerIds[0] !== bId) {
      data(
        await send(a, 'game:action', {
          actionId: 'pass-a-0001',
          version: opened.view.version,
          action: { type: 'PASS' },
        }),
      );
    }
    const played = await bTurnPlayed;
    expect(controlOf(played, bId)).toBe('afk');

    const again = await server.client(bWho);
    const current = next<GameStateMessage>(again, 'game:state');
    data(await send<RoomJoined>(again, 'room:join', { code }));
    // Their own moves wait until they take the seat back (plan 5.2).
    const refused = await send(again, 'game:action', {
      actionId: 'pass-b-0001',
      version: (await current).view.version,
      action: { type: 'PASS' },
    });
    expect(refused).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    const back = stateWhere(a, (m) => controlOf(m, bId) === 'human');
    data(await send(again, 'game:takeBackControl'));
    expect(controlOf(await back, bId)).toBe('human');
  });

  it('hands the seat to a bot at once when a player leaves mid-game (G3)', async () => {
    const { a, b, bId } = await twoPlayerGame();
    const handed = stateWhere(a, (m) => controlOf(m, bId) === 'afk');
    const started = Date.now();
    data(await send(b, 'room:leave'));
    await handed;
    expect(Date.now() - started).toBeLessThan(TIMING.graceMs);
  });

  it('keeps the seat while another tab is open', async () => {
    const { a, bWho, b, code, bId } = await twoPlayerGame();
    const second = await server.client(bWho);
    data(await send<RoomJoined>(second, 'room:join', { code }));
    let afk = false;
    a.on('game:state', (m: GameStateMessage) => {
      if (controlOf(m, bId) === 'afk') afk = true;
    });
    b.disconnect();
    await pause(TIMING.graceMs * 2);
    expect(afk).toBe(false);
    const state = next<RoomView>(second, 'room:state');
    data(await send<RoomJoined>(second, 'room:join', { code }));
    expect((await state).seats[1]).toMatchObject({ memberId: bId, connected: true });
  });

  it('lets only a seated player take back control', async () => {
    const { code } = await twoPlayerGame();
    const watcher = await server.client();
    data(await send<RoomJoined>(watcher, 'room:join', { code, as: 'spectator' }));
    const reply = await send(watcher, 'game:takeBackControl');
    expect(reply).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await send(watcher, 'game:takeBackControl', { extra: 1 })).toMatchObject({
      ok: false,
      error: { code: 'bad_request' },
    });
  });
});
