import type { Ack, GameMoveResult, GameStateMessage, RoomJoined } from '@stock-ex/shared';
import type { SocketIdentity } from '@stock-ex/shared/socket-token';
import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GameStore } from '../src/game/game-store.js';
import { InFlight } from '../src/realtime/in-flight.js';
import { data, next, openRoom, send, startServer } from './support.js';

// Long clocks and no bots: only the moves under test change the game.
const TIMING = { countdownMs: 50, turnMs: 30_000, decisionMs: 30_000 };

// The concurrency done-when (docs/GAME_SERVER_PLAN.md 7): two server instances on one Redis.
describe('game concurrency across two servers', () => {
  let one: Awaited<ReturnType<typeof startServer>>;
  let two: Awaited<ReturnType<typeof startServer>>;

  beforeAll(async () => {
    [one, two] = await Promise.all([
      startServer({ addressBase: 150, timing: TIMING }),
      startServer({ addressBase: 170, timing: TIMING }),
    ]);
  });
  afterEach(() => {
    one.disconnectAll();
    two.disconnectAll();
  });
  afterAll(async () => {
    await Promise.all([one.stop(), two.stop()]);
  });

  /** Two players, each with a tab on both servers, in a running game. */
  async function game() {
    const whoA: SocketIdentity = one.guest();
    const whoB: SocketIdentity = one.guest();
    const a1 = await one.client(whoA);
    const room = await openRoom(a1, { periods: 1 });
    const code = room.room.code;
    const a2 = await two.client(whoA);
    const b1 = await one.client(whoB);
    const b2 = await two.client(whoB);
    for (const tab of [a2, b1, b2]) data(await send<RoomJoined>(tab, 'room:join', { code }));
    const opened = next<GameStateMessage>(a1, 'game:state');
    data(await send(a1, 'room:start'));
    const state = await opened;
    const aId = room.you.memberId;
    const moverIsA = state.view.waiting?.playerIds[0] === aId;
    return {
      code,
      version: state.view.version,
      mover: (moverIsA ? [a1, a2] : [b1, b2]) satisfies [Socket, Socket],
      other: (moverIsA ? [b1, b2] : [a1, a2]) satisfies [Socket, Socket],
      moverId: state.view.waiting?.playerIds[0] ?? '',
    };
  }

  const snapshotOf = async (code: string) => {
    const snapshot = await one.app.get(GameStore).get(code);
    if (!snapshot) throw new Error('no game');
    return snapshot;
  };

  /** Sends `count` moves at once, alternating between the two tabs (servers). */
  function burst([first, second]: [Socket, Socket], count: number, move: (i: number) => object) {
    return Promise.all(
      Array.from({ length: count }, (_, i) =>
        send<GameMoveResult>(i % 2 ? second : first, 'game:action', move(i)),
      ),
    );
  }

  it('applies the same move sent 20 times at once, from both servers, exactly once', async () => {
    const { code, version, mover } = await game();
    const replies = await burst(mover, 20, () => ({
      actionId: 'same-move-01',
      version,
      action: { type: 'PASS' },
    }));
    expect(replies.every((r) => r.ok && r.data.version === version + 1)).toBe(true);
    const snapshot = await snapshotOf(code);
    expect(snapshot.state.version).toBe(version + 1);
    expect(snapshot.log).toHaveLength(1);
  });

  it('accepts only one of 20 different moves for the same version', async () => {
    const { code, version, mover } = await game();
    const replies = await burst(mover, 20, (i) => ({
      actionId: `racing-move-${String(i).padStart(2, '0')}`,
      version,
      action: { type: 'PASS' },
    }));
    const accepted = replies.filter((r) => r.ok);
    expect(accepted).toHaveLength(1);
    expect(
      replies.filter((r: Ack<GameMoveResult>) => !r.ok && r.error.engineCode === 'STALE_VERSION'),
    ).toHaveLength(19);
    expect((await snapshotOf(code)).log).toHaveLength(1);
  });

  it('lets only one buyer take the last shares in the bank', async () => {
    const { code, version, mover, other, moverId } = await game();
    // Leave the bank 1,000 shares of C1, the rest with the other player; give the mover cash.
    await one.app.get(GameStore).store.change(code, (snapshot) => {
      const c1 = snapshot.state.companies.C1;
      const state = {
        ...snapshot.state,
        companies: { ...snapshot.state.companies, C1: { ...c1, bank: 1000 } },
        players: snapshot.state.players.map((p) =>
          p.id === moverId
            ? { ...p, cash: 50_000_000 }
            : {
                ...p,
                holdings: { ...p.holdings, C1: 199_000 },
                since: { ...p.since, C1: { held: 0, chairman: 0 } },
              },
        ),
      };
      return { ok: true, value: { ...snapshot, state }, result: null };
    });

    const buys = await burst(mover, 20, (i) => ({
      actionId: `last-shares-${String(i).padStart(2, '0')}`,
      version,
      action: { type: 'BUY', companyId: 'C1', qty: 1000 },
    }));
    expect(buys.filter((r) => r.ok)).toHaveLength(1);

    // The other player's turn now; the bank is empty.
    const late = await send<GameMoveResult>(other[0], 'game:action', {
      actionId: 'too-late-001',
      version: version + 1,
      action: { type: 'BUY', companyId: 'C1', qty: 1000 },
    });
    expect(late).toMatchObject({ ok: false, error: { engineCode: 'BANK_SHORT' } });
    const { state } = await snapshotOf(code);
    expect(state.companies.C1.bank).toBe(0);
    expect(state.players.find((p) => p.id === moverId)?.holdings.C1).toBe(1000);
  });

  it('refuses new events once shutdown begins', async () => {
    const third = await startServer({ addressBase: 190, timing: TIMING });
    try {
      const tab = await third.client();
      await openRoom(tab, { periods: 1 });
      third.app.get(InFlight).stopAccepting();
      for (const event of ['room:addBot', 'room:leave', 'chat:send']) {
        const payload = event === 'chat:send' ? { text: 'hello' } : {};
        expect(await send(tab, event, payload)).toMatchObject({
          ok: false,
          error: { code: 'unavailable' },
        });
      }
    } finally {
      third.disconnectAll();
      await third.stop();
    }
  });
});
