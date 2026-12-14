import { BOT_NAMES, roomSettingsSchema } from '@stock-ex/shared';
import type { SocketIdentity } from '@stock-ex/shared/socket-token';
import { describe, expect, it } from 'vitest';
import {
  abandonCountdown,
  addBot,
  cancelCountdown,
  disconnect,
  finish,
  gameSetup,
  join,
  joinedAs,
  kick,
  leave,
  newRoom,
  openMarket,
  rematchInLobby,
  rematchSameTable,
  removeBot,
  spectate,
  startCountdown,
  takeSeat,
  updateSettings,
  view,
  viewerOf,
  type Outcome,
  type RoomState,
} from './room-rules.js';

const SETTINGS = roomSettingsSchema.parse({ maxSeats: 2 });
const asha: SocketIdentity = { kind: 'user', id: 'usr_asha', name: 'Asha' };
const ravi: SocketIdentity = { kind: 'user', id: 'usr_ravi', name: 'Ravi' };
const guest = (n: number, name = `Guest${n}`): SocketIdentity => ({
  kind: 'guest',
  id: `g_${String(n).padStart(22, 'x')}`,
  name,
});

const SOCKET = 'sock-1';
const NOW = 1_000_000;
let ids = 0;
const mid = () => `m_${String(++ids).padStart(12, '0')}`;

function ok(outcome: Outcome): RoomState {
  if (!outcome.ok) throw new Error(`expected ok, got ${outcome.error.code}`);
  if (!outcome.room) throw new Error('room closed');
  return outcome.room;
}
const errorCode = (outcome: Outcome) => (outcome.ok ? 'ok' : outcome.error.code);

const fresh = () => newRoom('AB2CD', asha, SETTINGS, mid(), SOCKET);

describe('room rules', () => {
  it('seats the creator as host and fills seats in order', () => {
    const room = ok(join(fresh(), ravi, 'player', mid(), SOCKET));
    const seats = view(room).seats;
    expect(seats.map((s) => s?.name)).toEqual(['Asha', 'Ravi']);
    expect(seats[0]?.isHost).toBe(true);
  });

  it('never shows account or guest ids to other clients', () => {
    const room = ok(join(fresh(), guest(1), 'spectator', mid(), SOCKET));
    expect(JSON.stringify(view(room))).not.toMatch(/usr_|g_x/);
  });

  it('offers spectating when the seats are full', () => {
    const room = ok(join(fresh(), ravi, 'player', mid(), SOCKET));
    expect(errorCode(join(room, guest(1), 'player', mid(), SOCKET))).toBe('conflict');
    expect(view(ok(join(room, guest(1), 'spectator', mid(), SOCKET))).spectators).toHaveLength(1);
  });

  it('caps spectators at ten', () => {
    let room = fresh();
    for (let n = 1; n <= 10; n++) room = ok(join(room, guest(n), 'spectator', mid(), SOCKET));
    expect(errorCode(join(room, guest(11), 'spectator', mid(), SOCKET))).toBe('conflict');
  });

  it('keeps names unique at the table, ignoring case', () => {
    expect(errorCode(join(fresh(), guest(1, 'ASHA'), 'spectator', mid(), SOCKET))).toBe('conflict');
  });

  it('lets guests watch but not sit at an accounts-only table', () => {
    const room = newRoom('AB2CD', asha, { ...SETTINGS, accountsOnly: true }, mid(), SOCKET);
    expect(errorCode(join(room, guest(1), 'player', mid(), SOCKET))).toBe('forbidden');
    const watching = ok(join(room, guest(1), 'spectator', mid(), SOCKET));
    expect(errorCode(takeSeat(watching, guest(1).id))).toBe('forbidden');
  });

  it('gives a returning identity its old place, marked connected', () => {
    const room = ok(join(fresh(), ravi, 'player', mid(), SOCKET));
    const away = ok(disconnect(room, ravi.id, SOCKET, NOW));
    expect(view(away).seats[1]?.connected).toBe(false);
    const back = ok(join(away, ravi, 'spectator', mid(), SOCKET));
    expect(joinedAs(back, ravi.id)?.you.role).toBe('player');
    expect(view(back).seats[1]?.connected).toBe(true);
  });

  it('moves between seat and spectators', () => {
    const room = ok(join(fresh(), ravi, 'player', mid(), SOCKET));
    const watching = ok(spectate(room, ravi.id));
    expect(view(watching).seats[1]).toBeNull();
    expect(view(ok(takeSeat(watching, ravi.id))).seats[1]?.name).toBe('Ravi');
  });

  it('removes a spectator who disconnects', () => {
    const room = ok(join(fresh(), guest(1), 'spectator', mid(), SOCKET));
    expect(view(ok(disconnect(room, guest(1).id, SOCKET, NOW))).spectators).toHaveLength(0);
  });

  it('hands the host role to the next connected player, then closes the empty room', () => {
    let room = ok(join(fresh(), guest(1), 'spectator', mid(), SOCKET));
    room = ok(join(room, ravi, 'player', mid(), SOCKET));
    room = ok(leave(room, asha.id, NOW));
    expect(view(room).seats[1]).toMatchObject({ name: 'Ravi', isHost: true });
    room = ok(leave(room, ravi.id, NOW));
    expect(view(room).spectators[0]?.isHost).toBe(true);
    const last = leave(room, guest(1).id, NOW);
    expect(last.ok && last.room).toBeNull();
  });

  it('lets only the host kick, and not themselves', () => {
    const room = ok(join(fresh(), ravi, 'player', mid(), SOCKET));
    const raviId = joinedAs(room, ravi.id)?.you.memberId ?? '';
    const ashaId = joinedAs(room, asha.id)?.you.memberId ?? '';
    expect(errorCode(kick(room, ravi.id, ashaId))).toBe('forbidden');
    expect(errorCode(kick(room, asha.id, ashaId))).toBe('bad_request');
    const kicked = kick(room, asha.id, raviId);
    expect(kicked.ok && kicked.removed?.identityId).toBe(ravi.id);
  });

  it('refuses actions from someone who is not in the room', () => {
    for (const outcome of [
      takeSeat(fresh(), 'usr_x'),
      spectate(fresh(), 'usr_x'),
      leave(fresh(), 'usr_x', NOW),
    ]) {
      expect(errorCode(outcome)).toBe('not_found');
    }
  });
});

describe('bots in the lobby', () => {
  const big = () =>
    newRoom('AB2CD', asha, roomSettingsSchema.parse({ maxSeats: 4 }), mid(), SOCKET);

  it('lets only the host seat a bot, in the first free seat, with a free name', () => {
    let room = ok(join(big(), ravi, 'player', mid(), SOCKET));
    expect(errorCode(addBot(room, ravi.id, 'easy', mid(), BOT_NAMES))).toBe('forbidden');
    room = ok(addBot(room, asha.id, 'hard', mid(), ['Ravi', 'Tara']));
    const bot = view(room).seats[2];
    expect(bot).toMatchObject({ kind: 'bot', botLevel: 'hard', name: 'Tara', isHost: false });
  });

  it('refuses a bot when every seat is taken', () => {
    const room = ok(join(fresh(), ravi, 'player', mid(), SOCKET));
    expect(errorCode(addBot(room, asha.id, 'easy', mid(), BOT_NAMES))).toBe('conflict');
  });

  it('removes bots with removeBot, not kick, and only for the host', () => {
    const botId = mid();
    let room = ok(addBot(big(), asha.id, 'medium', botId, BOT_NAMES));
    room = ok(join(room, ravi, 'player', mid(), SOCKET));
    expect(errorCode(kick(room, asha.id, botId))).toBe('bad_request');
    expect(errorCode(removeBot(room, ravi.id, botId))).toBe('forbidden');
    room = ok(removeBot(room, asha.id, botId));
    expect(view(room).seats.filter((s) => s?.kind === 'bot')).toHaveLength(0);
  });

  it('never makes a bot host, and closes a room left with only bots', () => {
    let room = ok(addBot(big(), asha.id, 'easy', mid(), BOT_NAMES));
    room = ok(join(room, ravi, 'player', mid(), SOCKET));
    const handed = ok(leave(room, asha.id, NOW));
    expect(view(handed).seats.find((s) => s?.isHost)?.name).toBe('Ravi');
    const outcome = leave(handed, ravi.id, NOW);
    expect(outcome.ok && outcome.room).toBeNull();
  });

  it('keeps bots out of identity lookups', () => {
    const botId = mid();
    const room = ok(addBot(big(), asha.id, 'easy', botId, BOT_NAMES));
    expect(errorCode(leave(room, `bot:${botId}`, NOW))).toBe('not_found');
  });
});

describe('settings', () => {
  const four = () =>
    newRoom('AB2CD', asha, roomSettingsSchema.parse({ maxSeats: 4 }), mid(), SOCKET);

  it('lets only the host change settings, merging house rules one at a time', () => {
    const room = ok(join(four(), ravi, 'player', mid(), SOCKET));
    expect(errorCode(updateSettings(room, ravi.id, { periods: 3 }))).toBe('forbidden');
    const changed = ok(
      updateSettings(room, asha.id, { periods: 3, houseRules: { currencyMode: 'scaled' } }),
    );
    expect(changed.settings).toMatchObject({ periods: 3, turnSeconds: 45 });
    expect(changed.settings.houseRules).toMatchObject({
      currencyMode: 'scaled',
      debentureRedeemPrice: 'opening',
    });
  });

  it('packs seated players into fewer seats, in order', () => {
    let room = ok(join(four(), ravi, 'player', mid(), SOCKET));
    room = ok(addBot(room, asha.id, 'easy', mid(), ['Tara']));
    room = ok(spectate(room, ravi.id));
    // Seats now: Asha 0, Tara 2. Two seats keep both, packed.
    const packed = ok(updateSettings(room, asha.id, { maxSeats: 2 }));
    expect(view(packed).seats.map((s) => s?.name)).toEqual(['Asha', 'Tara']);
  });

  it('refuses fewer seats than players, or logged-in only with guests seated', () => {
    let room = ok(join(four(), ravi, 'player', mid(), SOCKET));
    room = ok(join(room, guest(1), 'player', mid(), SOCKET));
    expect(errorCode(updateSettings(room, asha.id, { maxSeats: 2 }))).toBe('conflict');
    expect(errorCode(updateSettings(room, asha.id, { accountsOnly: true }))).toBe('conflict');
  });

  it('refuses values the engine would not accept', () => {
    const merged = updateSettings(four(), asha.id, { startingCash: 100 });
    expect(errorCode(merged)).toBe('bad_request');
  });
});

describe('opening the market', () => {
  const AT = 1_000;
  const four = () =>
    newRoom('AB2CD', asha, roomSettingsSchema.parse({ maxSeats: 4 }), mid(), SOCKET);
  const ready = () => ok(addBot(four(), asha.id, 'easy', mid(), ['Tara']));

  it('lets only the host start, with at least 2 players, from the lobby', () => {
    expect(errorCode(startCountdown(four(), asha.id, AT))).toBe('conflict');
    const room = ok(join(ready(), ravi, 'spectator', mid(), SOCKET));
    expect(errorCode(startCountdown(room, ravi.id, AT))).toBe('forbidden');
    const counting = ok(startCountdown(room, asha.id, AT));
    expect(view(counting)).toMatchObject({ status: 'countdown', startsAt: AT });
    expect(errorCode(startCountdown(counting, asha.id, AT))).toBe('conflict');
  });

  it('cancels back to the lobby, and ignores a stopped countdown', () => {
    const counting = ok(startCountdown(ready(), asha.id, AT));
    const lobby = ok(cancelCountdown(counting, asha.id));
    expect(lobby).toMatchObject({ status: 'lobby', startsAt: null });
    expect(errorCode(openMarket(lobby, AT))).toBe('conflict');
    const again = ok(startCountdown(lobby, asha.id, AT + 1));
    expect(errorCode(openMarket(again, AT))).toBe('conflict');
    expect(ok(openMarket(again, AT + 1)).status).toBe('playing');
    expect(ok(abandonCountdown(again, AT + 1)).status).toBe('lobby');
  });

  it('builds the engine setup from the seats, with member ids as player ids', () => {
    const room = ok(join(ready(), ravi, 'player', mid(), SOCKET));
    const setup = gameSetup(room);
    expect(setup.settings).toEqual({
      periods: 5,
      startingCash: 600_000,
      houseRules: room.settings.houseRules,
    });
    expect(setup.players.map((p) => [p.seat, p.name, p.isBot])).toEqual([
      [0, 'Asha', false],
      [1, 'Tara', true],
      [2, 'Ravi', false],
    ]);
    expect(setup.players[0]?.id).toBe(view(room).seats[0]?.memberId);
  });

  it('fixes seats and settings once the countdown starts', () => {
    let room = ok(join(ready(), ravi, 'spectator', mid(), SOCKET));
    room = ok(startCountdown(room, asha.id, AT));
    expect(errorCode(takeSeat(room, ravi.id))).toBe('conflict');
    expect(errorCode(spectate(room, asha.id))).toBe('conflict');
    expect(errorCode(updateSettings(room, asha.id, { periods: 2 }))).toBe('conflict');
    expect(errorCode(addBot(room, asha.id, 'easy', mid(), BOT_NAMES))).toBe('conflict');
    expect(errorCode(join(room, guest(7), 'player', mid(), SOCKET))).toBe('conflict');
    expect(join(room, guest(8), 'spectator', mid(), SOCKET).ok).toBe(true);
  });

  it('keeps a player who leaves mid-game on their seat, away, and passes the host on', () => {
    let room = ok(join(ready(), ravi, 'player', mid(), SOCKET));
    room = ok(openMarket(ok(startCountdown(room, asha.id, AT)), AT));
    expect(errorCode(kick(room, asha.id, viewerOf(room, ravi.id) ?? ''))).toBe('conflict');
    const left = ok(leave(room, asha.id, NOW));
    expect(view(left).seats[0]).toMatchObject({ name: 'Asha', connected: false, isHost: false });
    expect(view(left).seats[2]).toMatchObject({ name: 'Ravi', isHost: true });
    // Rejoining with the same identity gives the seat back.
    expect(view(ok(join(left, asha, 'player', mid(), SOCKET))).seats[0]?.connected).toBe(true);
  });

  it('gives a game view only to seated members', () => {
    const room = ok(join(ready(), ravi, 'spectator', mid(), SOCKET));
    expect(viewerOf(room, asha.id)).toBe(view(room).seats[0]?.memberId);
    expect(viewerOf(room, ravi.id)).toBeNull();
    expect(viewerOf(room, 'nobody')).toBeNull();
  });
});

describe('presence and game over', () => {
  const AT = 1_000;
  const playing = () => {
    const room = ok(
      join(newRoom('AB2CD', asha, SETTINGS, mid(), SOCKET), ravi, 'player', mid(), 'r-1'),
    );
    return ok(openMarket(ok(startCountdown(room, asha.id, AT)), AT));
  };

  it('keeps a player connected while another tab is open, and marks them away after the last', () => {
    const room = ok(join(playing(), ravi, 'player', mid(), 'r-2'));
    const one = disconnect(room, ravi.id, 'r-1', NOW);
    expect(one.ok && one.away).toBeUndefined();
    expect(view(ok(one)).seats[1]?.connected).toBe(true);
    const both = disconnect(ok(one), ravi.id, 'r-2', NOW);
    const ravisId = viewerOf(room, ravi.id);
    expect(both.ok && both.away).toEqual({ memberId: ravisId, since: NOW });
    // A socket the room doesn't know changes nothing.
    expect(disconnect(ok(both), ravi.id, 'r-9', NOW + 5)).toMatchObject({
      ok: true,
      room: ok(both),
    });
  });

  it('clears the away mark when they come back', () => {
    const away = ok(disconnect(playing(), ravi.id, 'r-1', NOW));
    const back = ok(join(away, ravi, 'player', mid(), 'r-3'));
    expect(back.members.find((m) => m.identityId === ravi.id)).toMatchObject({
      connected: true,
      awaySince: null,
      sockets: ['r-3'],
    });
  });

  it('signals an away player only while a game runs', () => {
    const lobby = ok(
      join(newRoom('AB2CD', asha, SETTINGS, mid(), SOCKET), ravi, 'player', mid(), 'r-1'),
    );
    const outcome = disconnect(lobby, ravi.id, 'r-1', NOW);
    expect(outcome.ok && outcome.away).toBeUndefined();
    const left = leave(playing(), ravi.id, NOW);
    expect(left.ok && left.away?.since).toBe(NOW);
  });

  it('finishes a running game, then lets only the host pick a rematch', () => {
    expect(errorCode(rematchSameTable(playing(), asha.id, AT))).toBe('conflict');
    const done = ok(finish(playing()));
    expect(done.status).toBe('finished');
    expect(errorCode(finish(done))).toBe('conflict');
    expect(errorCode(rematchSameTable(done, ravi.id, AT))).toBe('forbidden');
    expect(errorCode(rematchInLobby(done, ravi.id))).toBe('forbidden');
    expect(ok(rematchSameTable(done, asha.id, AT + 5))).toMatchObject({
      status: 'countdown',
      startsAt: AT + 5,
    });
    const lobby = ok(rematchInLobby(done, asha.id));
    expect(lobby).toMatchObject({ status: 'lobby', startsAt: null });
    expect(view(lobby).seats.filter(Boolean)).toHaveLength(2);
  });
});
