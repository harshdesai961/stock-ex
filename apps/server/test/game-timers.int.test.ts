import type { GameStateMessage, RoomJoined } from '@stock-ex/shared';
import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { data, next, openRoom, send, startServer } from './support.js';

const TIMING = { countdownMs: 50, turnMs: 300, decisionMs: 300, botMinMs: 5, botMaxMs: 20 };

/** Resolves with the first game:state on `socket` that passes `test`. */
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

// Timers and bots as BullMQ jobs (docs/GAME_SERVER_PLAN.md 5.4), with a short clock through DI.
describe('game timers and bots', () => {
  let server: Awaited<ReturnType<typeof startServer>>;

  beforeAll(async () => {
    server = await startServer({ addressBase: 200, timing: TIMING });
  });
  afterEach(() => {
    server.disconnectAll();
  });
  afterAll(async () => {
    await server.stop();
  });

  it('passes a turn for a player whose timer runs out, and shows the timer', async () => {
    const a = await server.client();
    const room = await openRoom(a, { periods: 1 });
    const b = await server.client();
    data(await send<RoomJoined>(b, 'room:join', { code: room.room.code }));
    const first = next<GameStateMessage>(a, 'game:state');
    data(await send(a, 'room:start'));
    const opened = await first;
    expect(opened.timer).toMatchObject({ kind: 'TURN', totalSeconds: 0.3 });
    expect(opened.timer?.playerIds).toEqual(opened.view.waiting?.playerIds);
    const waitedOn = opened.view.waiting?.playerIds[0];

    // Nobody moves: the timer passes for the waiting player and the turn moves on.
    const after = await stateWhere(a, (m) => m.view.version === opened.view.version + 1);
    expect(after.view.waiting?.playerIds[0]).not.toBe(waitedOn);
    expect(after.timer?.deadline).toBeGreaterThan(opened.timer?.deadline ?? 0);
  });

  it('plays a whole game with bots and an idle player, to Game Over', async () => {
    const host = await server.client();
    await openRoom(host, { periods: 1 });
    data(await send(host, 'room:addBot', { level: 'easy' }));
    data(await send(host, 'room:addBot', { level: 'hard' }));
    const over = stateWhere(host, (m) => m.view.phase.kind === 'GAME_OVER');
    data(await send(host, 'room:start'));
    const final = await over;
    expect(final.timer).toBeNull();
    expect(final.view.seed).toMatch(/^[0-9a-f]{32}$/);
    expect(final.view.players.filter((p) => p.isBot)).toHaveLength(2);
  }, 30_000);

  it('keeps a pending timer when its server stops, and another server fires it', async () => {
    const slow = await startServer({ addressBase: 230, timing: { ...TIMING, turnMs: 4000 } });
    const who = slow.guest();
    const a = await slow.client(who);
    const room = await openRoom(a, { periods: 1 });
    const b = await slow.client();
    data(await send<RoomJoined>(b, 'room:join', { code: room.room.code }));
    const first = next<GameStateMessage>(a, 'game:state');
    data(await send(a, 'room:start'));
    const opened = await first;
    const deadline = opened.timer?.deadline ?? 0;
    // Its worker closes first thing, well before the deadline; the timeout job stays in Redis.
    expect(Date.now()).toBeLessThan(deadline - 2000);
    await slow.stop();
    slow.disconnectAll();

    // Back on the other server: the turn is passed once, at the original deadline, by its worker.
    const again = await server.client(who);
    const passed = stateWhere(again, (m) => m.view.version > opened.view.version);
    data(await send<RoomJoined>(again, 'room:join', { code: room.room.code }));
    const after = await passed;
    expect(after.view.version).toBe(opened.view.version + 1);
    const firedAt = (after.timer?.deadline ?? 0) - (after.timer?.totalSeconds ?? 0) * 1000;
    expect(firedAt).toBeGreaterThanOrEqual(deadline);
  }, 20_000);
});
