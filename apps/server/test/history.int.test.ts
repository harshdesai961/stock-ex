import { randomUUID } from 'node:crypto';
import {
  createDb,
  deleteAccount,
  exportAccount,
  getGameForUser,
  getUserStats,
  saveFinishedGame,
} from '@stock-ex/db';
import { DEFAULT_SETTINGS } from '@stock-ex/engine';
import type { FinishedGame, LeaderboardResponse, RoomView } from '@stock-ex/shared';
import type { Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LeaderboardService } from '../src/history/leaderboard.service.js';
import { MaintenanceService } from '../src/history/maintenance.service.js';
import { data, openRoom, send, startServer } from './support.js';

// Saving finished games, leaderboards and account maintenance (docs/PERSISTENCE_PLAN.md 6).
const TIMING = { countdownMs: 50, turnMs: 120, decisionMs: 120, botMinMs: 5, botMaxMs: 15 };
const YEAR_MS = 365 * 86_400_000;

function roomWhere(socket: Socket, test: (room: RoomView) => boolean) {
  return new Promise<RoomView>((resolve) => {
    const listener = (room: RoomView) => {
      if (!test(room)) return;
      socket.off('room:state', listener);
      resolve(room);
    };
    socket.on('room:state', listener);
  });
}

async function until<T>(read: () => Promise<T | undefined>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

describe('saved games', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  let client: ReturnType<typeof createDb>;

  async function newAccount(name: string, lastActiveAt = new Date()) {
    const id = randomUUID();
    await client.sql`insert into users (id, name, email, email_verified, created_at, updated_at)
      values (${id}, ${name}, ${`${id}@example.test`}, true, now(), now())`;
    await client.sql`insert into profiles (user_id, last_active_at) values (${id}, ${lastActiveAt.toISOString()}::timestamptz)`;
    return id;
  }

  const userExists = async (id: string) =>
    (await client.sql`select 1 from users where id = ${id}`).length === 1;

  /** Rows in games (by id) or game_events (by game id); the table name is a fixed literal. */
  async function count(table: 'games' | 'game_events', gameId: string): Promise<number> {
    const rows =
      table === 'games'
        ? await client.sql<
            { n: number }[]
          >`select count(*)::int as n from games where id = ${gameId}`
        : await client.sql<
            { n: number }[]
          >`select count(*)::int as n from game_events where game_id = ${gameId}`;
    return rows[0]?.n ?? 0;
  }

  /** A record like the server writes, with made-up results (the DB layer doesn't replay). */
  function record(seats: { userId: string | null; kind?: 'account' | 'guest' }[]): FinishedGame {
    return {
      gameId: randomUUID(),
      roomCode: 'ABCDE',
      settings: { ...DEFAULT_SETTINGS, periods: 1 },
      seed: '0123456789abcdef0123456789abcdef',
      rulesVersion: 1,
      startedAt: Date.now() - 60_000,
      finishedAt: Date.now(),
      seats: seats.map((s, seat) => ({
        seat,
        playerId: `m_${String(seat).repeat(12)}`,
        kind: s.kind ?? 'account',
        userId: s.userId,
        botName: null,
        botLevel: null,
        finalCash: 600_000 - seat,
        finalNetWorth: 900_000 - seat * 1000,
        placement: seat + 1,
      })),
      log: [{ kind: 'TIMEOUT' }],
    };
  }

  beforeAll(async () => {
    server = await startServer({ addressBase: 120, timing: TIMING });
    client = createDb(server.env.DATABASE_URL, { max: 2 });
  });
  afterAll(async () => {
    server.disconnectAll();
    await server.stop();
    await client.sql.end();
  });

  it('saves a finished game with an account seat, with no guest nicknames, and replays it', async () => {
    const userId = await newAccount('Asha');
    const host = await server.client({ kind: 'user', id: userId, name: 'Asha' });
    const room = await openRoom(host, { periods: 1 });
    data(await send(host, 'room:addBot', { level: 'easy' }));
    const finished = roomWhere(host, (r) => r.status === 'finished');
    data(await send(host, 'room:start'));
    await finished;

    const game = await until(async () => {
      const [row] = await client.sql<
        { id: string }[]
      >`select id from games where room_code = ${room.room.code}`;
      return row ? await getGameForUser(client.db, userId, row.id) : undefined;
    });
    expect(game.seats.map((s) => s.kind).sort()).toEqual(['account', 'bot']);
    expect(game.you.placement).toBeGreaterThanOrEqual(1);
    const stats = await getUserStats(client.db, userId);
    expect(stats?.gamesPlayed).toBe(1);
    // A game with one person in it never counts for the leaderboards (P3).
    expect(stats?.leaderboardWins).toBe(0);
    expect(await count('game_events', game.id)).toBeGreaterThan(0);
    // Someone else's account can't see it.
    expect(await getGameForUser(client.db, await newAccount('Other'), game.id)).toBeUndefined();
  }, 60_000);

  it('saves nothing for a game of guests and bots', async () => {
    const host = await server.client();
    const room = await openRoom(host, { periods: 1 });
    data(await send(host, 'room:addBot', { level: 'easy' }));
    const finished = roomWhere(host, (r) => r.status === 'finished');
    data(await send(host, 'room:start'));
    await finished;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(await client.sql`select 1 from games where room_code = ${room.room.code}`).toHaveLength(
      0,
    );
  }, 60_000);

  it('saves a game once however often it is retried', async () => {
    const userId = await newAccount('Twice');
    const game = record([{ userId }, { userId: null, kind: 'guest' }]);
    expect(await saveFinishedGame(client.db, game, true)).toMatchObject({ saved: true });
    expect(await saveFinishedGame(client.db, game, true)).toMatchObject({ saved: false });
    expect((await getUserStats(client.db, userId))?.gamesPlayed).toBe(1);
  });

  it('keeps the move log append-only for the app role', async () => {
    const userId = await newAccount('Append');
    const game = record([{ userId }]);
    await saveFinishedGame(client.db, game, false);
    await expect(
      client.sql`update game_events set type = 'x' where game_id = ${game.gameId}`,
    ).rejects.toThrow(/permission denied/);
    await expect(
      client.sql`delete from game_events where game_id = ${game.gameId}`,
    ).rejects.toThrow(/permission denied/);
  });

  it('deleting an account anonymises shared games and removes games left with no account', async () => {
    const leaving = await newAccount('Leaving');
    const staying = await newAccount('Staying');
    const shared = record([{ userId: leaving }, { userId: staying }]);
    const alone = record([{ userId: leaving }, { userId: null, kind: 'guest' }]);
    await saveFinishedGame(client.db, shared, true);
    await saveFinishedGame(client.db, alone, true);

    expect(await deleteAccount(client.db, leaving)).toEqual({ deletedGames: 1 });
    expect(await userExists(leaving)).toBe(false);
    const kept = await getGameForUser(client.db, staying, shared.gameId);
    // The leaver's seat stays, unnamed; the summary never carries account ids at all.
    expect(kept?.seats.map((s) => [s.kind, s.accountName, s.you])).toEqual([
      ['account', null, false],
      ['account', 'Staying', true],
    ]);
    expect(await count('games', alone.gameId)).toBe(0);
    expect(await count('game_events', alone.gameId)).toBe(0);
  });

  it('exports a shared game without anything about the other players', async () => {
    const me = await newAccount('Exporter');
    const rival = await newAccount('Rival');
    const shared = record([{ userId: rival }, { userId: me }]);
    await client.sql`insert into accounts (id, account_id, provider_id, user_id, password)
      values (${randomUUID()}, ${me}, 'credential', ${me}, 'not-a-real-hash')`;
    await client.sql`insert into sessions (id, expires_at, token, user_id)
      values (${randomUUID()}, now() + interval '1 day', ${`token-${me}`}, ${me})`;
    await saveFinishedGame(client.db, shared, true);

    const data = await exportAccount(client.db, me);
    expect(data?.account).toMatchObject({ name: 'Exporter', email: `${me}@example.test` });
    expect(data?.signInMethods).toMatchObject([{ provider: 'email and password' }]);
    expect(data?.sessions).toHaveLength(1);
    // Our own seat in the game; the others are only a count.
    expect(data?.games).toMatchObject([
      { players: 2, seat: 'Seat 2', placement: 2, finalNetWorth: 899_000 },
    ]);
    const text = JSON.stringify(data);
    for (const hidden of [rival, 'Rival', 'not-a-real-hash', `token-${me}`]) {
      expect(text).not.toContain(hidden);
    }
    expect(await exportAccount(client.db, randomUUID())).toBeUndefined();
  });

  it('serves the leaderboards with names and avatars only', async () => {
    const winner = await newAccount('Winner');
    await server.app.get(LeaderboardService).recordWins([winner], Date.now());
    const response = await fetch(`${server.url}/api/leaderboards/all`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as LeaderboardResponse;
    const entry = body.entries.find((e) => e.name === 'Winner');
    expect(entry).toMatchObject({ wins: 1, avatar: { icon: 'bull', color: 'mint' } });
    expect(JSON.stringify(body)).not.toContain(winner);
    expect((await fetch(`${server.url}/api/leaderboards/month`)).status).toBe(404);
  });

  it('deletes expired sessions, links and old counters, and keeps the ones in use', async () => {
    const userId = await newAccount('Swept');
    const [old, live] = [randomUUID(), randomUUID()];
    const now = Date.now();
    const rows = [
      { id: old, days: -1, lastRequest: now - 2 * 86_400_000 },
      { id: live, days: 1, lastRequest: now - 60_000 },
    ];
    for (const { id, days, lastRequest } of rows) {
      const expires = new Date(now + days * 86_400_000).toISOString();
      await client.sql`insert into sessions (id, expires_at, token, user_id, ip_address)
        values (${id}, ${expires}::timestamptz, ${id}, ${userId}, '192.0.2.1')`;
      await client.sql`insert into verifications (id, identifier, value, expires_at)
        values (${id}, ${id}, 'x', ${expires}::timestamptz)`;
      await client.sql`insert into rate_limits (id, key, count, last_request)
        values (${id}, ${id}, 1, ${lastRequest})`;
    }
    expect((await server.app.get(MaintenanceService).run()).expired).toBeGreaterThanOrEqual(3);
    const ids = [old, live];
    expect(await client.sql`select id from sessions where id = any(${ids})`).toEqual([
      { id: live },
    ]);
    expect(await client.sql`select id from verifications where id = any(${ids})`).toEqual([
      { id: live },
    ]);
    expect(await client.sql`select id from rate_limits where id = any(${ids})`).toEqual([
      { id: live },
    ]);
  });

  it('warns accounts inactive for three years, then deletes them a month later', async () => {
    const sleepy = await newAccount('Sleepy', new Date(Date.now() - 3 * YEAR_MS - 40 * 86_400_000));
    const maintenance = server.app.get(MaintenanceService);
    expect((await maintenance.run()).noticed).toBeGreaterThanOrEqual(1);
    const [noticed] = await client.sql<
      { at: string | null }[]
    >`select inactivity_notice_at as at from profiles where user_id = ${sleepy}`;
    expect(noticed?.at).toBeTruthy();

    // Not yet: the month hasn't passed.
    await maintenance.run();
    expect(await userExists(sleepy)).toBe(true);

    // 31 days later, still inactive: deleted.
    expect((await maintenance.run(Date.now() + 31 * 86_400_000)).deleted).toBeGreaterThanOrEqual(1);
    expect(await userExists(sleepy)).toBe(false);
  });
});
