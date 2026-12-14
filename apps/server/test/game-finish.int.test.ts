import { replay } from '@stock-ex/engine';
import type { GameStateMessage, RoomJoined, RoomView } from '@stock-ex/shared';
import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GameStore } from '../src/game/game-store.js';
import { data, openRoom, send, startServer } from './support.js';

// Short clocks: the host never moves, so after 3 timeouts a bot plays for them too (G4).
const TIMING = { countdownMs: 50, turnMs: 120, decisionMs: 120, botMinMs: 5, botMaxMs: 15 };

function first<T>(socket: Socket, event: string, test: (message: T) => boolean) {
  return new Promise<T>((resolve) => {
    const listener = (message: T) => {
      if (!test(message)) return;
      socket.off(event, listener);
      resolve(message);
    };
    socket.on(event, listener);
  });
}
const roomWhere = (socket: Socket, test: (room: RoomView) => boolean) =>
  first<RoomView>(socket, 'room:state', test);
const stateWhere = (socket: Socket, test: (message: GameStateMessage) => boolean) =>
  first<GameStateMessage>(socket, 'game:state', test);

// Game Over and rematch (docs/GAME_SERVER_PLAN.md 5.6).
describe('game over and rematch', () => {
  let server: Awaited<ReturnType<typeof startServer>>;

  beforeAll(async () => {
    server = await startServer({ addressBase: 30, timing: TIMING });
  });
  afterEach(() => {
    server.disconnectAll();
  });
  afterAll(async () => {
    await server.stop();
  });

  /** A host and two bots play a 1-period game to Game Over. */
  async function finishedGame() {
    const host = await server.client();
    const room = await openRoom(host, { periods: 1 });
    data(await send(host, 'room:addBot', { level: 'easy' }));
    data(await send(host, 'room:addBot', { level: 'medium' }));
    const finished = roomWhere(host, (r) => r.status === 'finished');
    const over = stateWhere(host, (m) => m.view.phase.kind === 'GAME_OVER');
    data(await send(host, 'room:start'));
    return { host, code: room.room.code, final: await over, room: await finished };
  }

  it('finishes the room at Game Over, keeps the game for latecomers, and the log replays it', async () => {
    const [{ code, final }, other] = await Promise.all([finishedGame(), finishedGame()]);
    expect(final.timer).toBeNull();
    expect(final.view.seed).toMatch(/^[0-9a-f]{32}$/);

    // Someone arriving after the end sees the final table, seed included.
    const late = await server.client();
    const shown = stateWhere(late, () => true);
    data(await send<RoomJoined>(late, 'room:join', { code, as: 'spectator' }));
    expect((await shown).view.seed).toBe(final.view.seed);

    // The saved log rebuilds exactly the final state, timeouts and bot moves included.
    const snapshot = await server.app.get(GameStore).get(code);
    if (!snapshot) throw new Error('snapshot gone');
    const { settings, seed, players } = snapshot.state;
    const setup = players.map(({ id, seat, name, isBot }) => ({ id, seat, name, isBot }));
    const rebuilt = replay(settings, setup, seed, snapshot.log);
    expect(rebuilt.ok && rebuilt.state).toEqual(snapshot.state);

    // Back to the lobby: seats and settings kept, the old game dropped.
    const lobby = roomWhere(other.host, (r) => r.status === 'lobby');
    data(await send(other.host, 'room:rematch', { mode: 'lobby' }));
    expect((await lobby).seats.filter(Boolean)).toHaveLength(3);
    expect(await server.app.get(GameStore).get(other.code)).toBeNull();
  }, 60_000);

  it('starts the same table again with a new game, host only', async () => {
    const { host, code, final } = await finishedGame();
    const watcher = await server.client();
    data(await send<RoomJoined>(watcher, 'room:join', { code, as: 'spectator' }));
    expect(await send(watcher, 'room:rematch', { mode: 'same-table' })).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    expect(await send(host, 'room:rematch', { mode: 'replay' })).toMatchObject({
      ok: false,
      error: { code: 'bad_request' },
    });

    const counting = roomWhere(host, (r) => r.status === 'countdown');
    const fresh = stateWhere(host, (m) => m.view.phase.kind !== 'GAME_OVER');
    data(await send(host, 'room:rematch', { mode: 'same-table' }));
    await counting;
    const again = await fresh;
    expect(again.view.version).toBeLessThan(final.view.version);
    expect(again.view.seed).toBeNull();
    // The host is back in their own seat, not the bot that finished the last game for them.
    expect(Object.values(again.control).sort()).toEqual(['bot', 'bot', 'human']);
    expect(await send(host, 'room:rematch', { mode: 'lobby' })).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  }, 60_000);
});
