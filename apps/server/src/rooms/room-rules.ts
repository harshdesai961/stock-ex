import { PLAYERS_MIN, type GameSettings, type PlayerSetup } from '@stock-ex/engine';
import {
  MAX_SPECTATORS,
  roomSettingsSchema,
  type BotLevel,
  type RoomJoined,
  type RoomMemberView,
  type RoomRole,
  type RoomSettings,
  type RoomSettingsUpdate,
  type RoomStatus,
  type RoomView,
  type SocketError,
} from '@stock-ex/shared';
import type { SocketIdentity } from '@stock-ex/shared/socket-token';

// Lobby rules as pure functions: no Redis, no sockets, no clock. The room store runs them one
// at a time per room, and the gateway turns their results into replies and broadcasts.

export interface Member {
  memberId: string;
  /** Account or guest id from the socket token (`bot:<memberId>` for bots). Never sent out. */
  identityId: string;
  kind: SocketIdentity['kind'] | 'bot';
  /** Bots only. */
  botLevel?: BotLevel;
  name: string;
  role: RoomRole;
  /** 0-based seat for players; null for spectators. */
  seat: number | null;
  connected: boolean;
}

export interface RoomState {
  code: string;
  status: RoomStatus;
  /** When the countdown ends (epoch ms); also tells a stale countdown timer apart. */
  startsAt: number | null;
  hostMemberId: string;
  settings: RoomSettings;
  members: Member[];
}

/** `room: null` means the last member left and the room should be deleted. */
export type Outcome =
  { ok: true; room: RoomState | null; removed?: Member } | { ok: false; error: SocketError };

const fail = (code: SocketError['code'], message: string): Outcome => ({
  ok: false,
  error: { code, message },
});
export const NOT_A_MEMBER = fail('not_found', 'You aren’t in that room any more.');

const players = (room: RoomState) => room.members.filter((m) => m.role === 'player');
const spectators = (room: RoomState) => room.members.filter((m) => m.role === 'spectator');
/** People only: a bot never matches a socket identity. */
const findByIdentity = (room: RoomState, identityId: string) =>
  room.members.find((m) => m.kind !== 'bot' && m.identityId === identityId);

/** The host's member, if `identityId` is the host. */
function hostOf(room: RoomState, identityId: string): Member | null {
  const member = findByIdentity(room, identityId);
  return member?.memberId === room.hostMemberId ? member : null;
}

/** Once the market opens, seats are fixed until the game ends (G7). */
const gameOn = (room: RoomState) => room.status === 'playing' || room.status === 'finished';
const LOBBY_ONLY = (): Outcome =>
  fail('conflict', 'That can only change in the lobby, before the market opens.');

/** Who takes over as host: connected people first, then players by seat. Never a bot. */
function nextHost(members: readonly Member[], leavingId: string): string | undefined {
  return members
    .filter((m) => m.kind !== 'bot' && m.memberId !== leavingId)
    .sort(
      (a, b) =>
        Number(b.connected) - Number(a.connected) ||
        Number(b.role === 'player') - Number(a.role === 'player') ||
        (a.seat ?? Infinity) - (b.seat ?? Infinity),
    )[0]?.memberId;
}

function freeSeat(room: RoomState): number | null {
  const taken = new Set(players(room).map((m) => m.seat));
  for (let seat = 0; seat < room.settings.maxSeats; seat++) if (!taken.has(seat)) return seat;
  return null;
}

/** Why `identity` may not sit down, or null if they may. */
function seatProblem(room: RoomState, kind: Member['kind']): Outcome | null {
  if (kind === 'guest' && room.settings.accountsOnly) {
    return fail('forbidden', 'This table is for logged-in players. Log in to play, or watch.');
  }
  if (freeSeat(room) === null)
    return fail('conflict', 'All seats are taken. You can watch instead.');
  return null;
}

function replace(room: RoomState, member: Member): RoomState {
  return {
    ...room,
    members: room.members.map((m) => (m.memberId === member.memberId ? member : m)),
  };
}

export function newRoom(
  code: string,
  host: SocketIdentity,
  settings: RoomSettings,
  memberId: string,
): RoomState {
  return {
    code,
    status: 'lobby',
    startsAt: null,
    hostMemberId: memberId,
    settings,
    members: [
      {
        memberId,
        identityId: host.id,
        kind: host.kind,
        name: host.name,
        role: 'player',
        seat: 0,
        connected: true,
      },
    ],
  };
}

/** Joining again with the same identity (a refresh, a second tab) gets the same place back. */
export function join(
  room: RoomState,
  who: SocketIdentity,
  as: RoomRole,
  memberId: string,
): Outcome {
  const existing = findByIdentity(room, who.id);
  if (existing) return { ok: true, room: replace(room, { ...existing, connected: true }) };

  // Spec 8: names are unique at the table, ignoring case.
  const clash = room.members.some((m) => m.name.toLowerCase() === who.name.toLowerCase());
  if (clash) {
    return fail('conflict', `Someone here is already called ${who.name}. Pick another nickname.`);
  }

  let seat: number | null = null;
  if (as === 'player' && room.status !== 'lobby') {
    return fail(
      'conflict',
      room.status === 'countdown'
        ? 'The market is about to open. You can watch this game.'
        : 'This game has started. You can watch it.',
    );
  }
  if (as === 'player') {
    const problem = seatProblem(room, who.kind);
    if (problem) return problem;
    seat = freeSeat(room);
  } else if (spectators(room).length >= MAX_SPECTATORS) {
    return fail('conflict', 'This room already has the most spectators it allows.');
  }
  const member: Member = {
    memberId,
    identityId: who.id,
    kind: who.kind,
    name: who.name,
    role: as,
    seat,
    connected: true,
  };
  return { ok: true, room: { ...room, members: [...room.members, member] } };
}

export function takeSeat(room: RoomState, identityId: string): Outcome {
  const member = findByIdentity(room, identityId);
  if (!member) return NOT_A_MEMBER;
  if (member.role === 'player') return { ok: true, room };
  if (room.status !== 'lobby') return LOBBY_ONLY();
  const problem = seatProblem(room, member.kind);
  if (problem) return problem;
  return { ok: true, room: replace(room, { ...member, role: 'player', seat: freeSeat(room) }) };
}

export function spectate(room: RoomState, identityId: string): Outcome {
  const member = findByIdentity(room, identityId);
  if (!member) return NOT_A_MEMBER;
  if (member.role === 'spectator') return { ok: true, room };
  if (room.status !== 'lobby') return LOBBY_ONLY();
  if (spectators(room).length >= MAX_SPECTATORS) {
    return fail('conflict', 'This room already has the most spectators it allows.');
  }
  return { ok: true, room: replace(room, { ...member, role: 'spectator', seat: null }) };
}

/**
 * Removes a member. A departing host hands over to the next connected person, by seat; bots are
 * never host, so a room left with only bots closes.
 */
function remove(room: RoomState, member: Member): Outcome {
  const members = room.members.filter((m) => m.memberId !== member.memberId);
  const people = members.filter((m) => m.kind !== 'bot');
  if (people.length === 0) return { ok: true, room: null, removed: member };
  const hostMemberId =
    room.hostMemberId === member.memberId
      ? (nextHost(people, member.memberId) ?? room.hostMemberId)
      : room.hostMemberId;
  return { ok: true, room: { ...room, hostMemberId, members }, removed: member };
}

/**
 * Leaving. Once the market opens, a player keeps their seat in the game and is shown as away
 * (a bot takes the seat over in a later M2 PR, G3); the host role passes on as usual.
 */
export function leave(room: RoomState, identityId: string): Outcome {
  const member = findByIdentity(room, identityId);
  if (!member) return NOT_A_MEMBER;
  if (!gameOn(room) || member.role !== 'player') return remove(room, member);
  const away = replace(room, { ...member, connected: false });
  const hostMemberId =
    room.hostMemberId === member.memberId
      ? (nextHost(
          away.members.filter((m) => m.connected),
          member.memberId,
        ) ?? room.hostMemberId)
      : room.hostMemberId;
  return { ok: true, room: { ...away, hostMemberId } };
}

export function kick(room: RoomState, byIdentityId: string, memberId: string): Outcome {
  const host = hostOf(room, byIdentityId);
  if (!host) return fail('forbidden', 'Only the host can remove people from the room.');
  const target = room.members.find((m) => m.memberId === memberId);
  if (!target) return fail('not_found', 'That person has already left.');
  if (target.kind === 'bot')
    return fail('bad_request', 'Use Remove bot to take a bot off the table.');
  if (gameOn(room) && target.role === 'player') {
    return fail('conflict', 'Players can’t be removed once the market opens.');
  }
  if (target.memberId === host.memberId)
    return fail('bad_request', 'Use Leave to leave your own room.');
  return remove(room, target);
}

/**
 * A dropped connection: a player keeps their seat (so a refresh puts them back), a spectator
 * simply leaves. Bots taking over idle seats during a game arrive with M2's presence work.
 */
export function disconnect(room: RoomState, identityId: string): Outcome {
  const member = findByIdentity(room, identityId);
  if (!member) return NOT_A_MEMBER;
  if (member.role === 'spectator') return remove(room, member);
  return { ok: true, room: replace(room, { ...member, connected: false }) };
}

/**
 * The host seats a bot in the first free seat. `names` is the order to try (the gateway shuffles
 * BOT_NAMES); the first one nobody at the table uses wins.
 */
export function addBot(
  room: RoomState,
  byIdentityId: string,
  level: BotLevel,
  memberId: string,
  names: readonly string[],
): Outcome {
  if (!hostOf(room, byIdentityId)) return fail('forbidden', 'Only the host can add bots.');
  if (room.status !== 'lobby') return LOBBY_ONLY();
  const seat = freeSeat(room);
  if (seat === null) return fail('conflict', 'All seats are taken.');
  const taken = new Set(room.members.map((m) => m.name.toLowerCase()));
  const name = names.find((n) => !taken.has(n.toLowerCase())) ?? `Bot ${seat + 1}`;
  const bot: Member = {
    memberId,
    identityId: `bot:${memberId}`,
    kind: 'bot',
    botLevel: level,
    name,
    role: 'player',
    seat,
    connected: true,
  };
  return { ok: true, room: { ...room, members: [...room.members, bot] } };
}

export function removeBot(room: RoomState, byIdentityId: string, memberId: string): Outcome {
  if (!hostOf(room, byIdentityId)) return fail('forbidden', 'Only the host can remove bots.');
  if (room.status !== 'lobby') return LOBBY_ONLY();
  const target = room.members.find((m) => m.memberId === memberId);
  if (target?.kind !== 'bot') return fail('not_found', 'That bot has already gone.');
  return remove(room, target);
}

/**
 * The host changes settings. Fewer seats packs the table into the first seats, keeping its order;
 * it can't drop below the number already seated, and "logged-in only" can't start while guests
 * are seated.
 */
export function updateSettings(
  room: RoomState,
  byIdentityId: string,
  change: RoomSettingsUpdate,
): Outcome {
  if (!hostOf(room, byIdentityId)) return fail('forbidden', 'Only the host can change settings.');
  if (room.status !== 'lobby') return LOBBY_ONLY();
  const parsed = roomSettingsSchema.safeParse({
    ...room.settings,
    ...change,
    houseRules: { ...room.settings.houseRules, ...change.houseRules },
  });
  if (!parsed.success) return fail('bad_request', 'Those settings aren’t allowed.');
  const settings = parsed.data;
  const seated = players(room).sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0));
  if (seated.length > settings.maxSeats) {
    return fail(
      'conflict',
      `${seated.length} players are seated, so the table needs at least ${seated.length} seats.`,
    );
  }
  if (settings.accountsOnly && seated.some((m) => m.kind === 'guest')) {
    return fail('conflict', 'Guests are seated. Ask them to watch or log in first.');
  }
  const packed = seated.some((m) => (m.seat ?? 0) >= settings.maxSeats);
  const members = packed
    ? room.members.map((m) => {
        const index = seated.indexOf(m);
        return index === -1 ? m : { ...m, seat: index };
      })
    : room.members;
  return { ok: true, room: { ...room, settings, members } };
}

/** "Open the Market": the host starts the countdown (G5); `startsAt` is when it ends. */
export function startCountdown(room: RoomState, byIdentityId: string, startsAt: number): Outcome {
  if (!hostOf(room, byIdentityId)) return fail('forbidden', 'Only the host can open the market.');
  if (room.status !== 'lobby') return fail('conflict', 'The market is already opening.');
  if (players(room).length < PLAYERS_MIN) {
    return fail('conflict', 'At least 2 players need a seat. Add a bot or wait for a friend.');
  }
  return { ok: true, room: { ...room, status: 'countdown', startsAt } };
}

export function cancelCountdown(room: RoomState, byIdentityId: string): Outcome {
  if (!hostOf(room, byIdentityId))
    return fail('forbidden', 'Only the host can stop the countdown.');
  if (room.status !== 'countdown') return fail('conflict', 'There’s no countdown to stop.');
  return { ok: true, room: { ...room, status: 'lobby', startsAt: null } };
}

const STOPPED = (): Outcome => fail('conflict', 'That countdown was stopped.');

/** The countdown ending at `startsAt` ran out and its game was created: the market is open. */
export function openMarket(room: RoomState, startsAt: number): Outcome {
  if (room.status !== 'countdown' || room.startsAt !== startsAt) return STOPPED();
  return { ok: true, room: { ...room, status: 'playing', startsAt: null } };
}

/** The countdown ran out but no game could start (too few players left): back to the lobby. */
export function abandonCountdown(room: RoomState, startsAt: number): Outcome {
  if (room.status !== 'countdown' || room.startsAt !== startsAt) return STOPPED();
  return { ok: true, room: { ...room, status: 'lobby', startsAt: null } };
}

/** The engine's settings and players for this room: player ids are member ids. */
export function gameSetup(room: RoomState): { settings: GameSettings; players: PlayerSetup[] } {
  const { periods, startingCash, houseRules } = room.settings;
  const seated = players(room).sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0));
  return {
    settings: { periods, startingCash, houseRules },
    players: seated.map((m) => ({
      id: m.memberId,
      seat: m.seat ?? 0,
      name: m.name,
      isBot: m.kind === 'bot',
    })),
  };
}

/** The level of the bot in seat `memberId`, or null if that seat isn't a bot. */
export function botLevelOf(room: RoomState, memberId: string): BotLevel | null {
  const member = room.members.find((m) => m.memberId === memberId);
  return member?.kind === 'bot' ? (member.botLevel ?? null) : null;
}

/** Whose view of the game a socket gets: its seated member's id, or null to watch. */
export function viewerOf(room: RoomState, identityId: string): string | null {
  const member = findByIdentity(room, identityId);
  return member?.role === 'player' ? member.memberId : null;
}

function memberView(room: RoomState, m: Member): RoomMemberView {
  return {
    memberId: m.memberId,
    name: m.name,
    kind: m.kind,
    botLevel: m.botLevel ?? null,
    isHost: m.memberId === room.hostMemberId,
    connected: m.connected,
  };
}

/** The public projection: identity ids stay on the server. */
export function view(room: RoomState): RoomView {
  const seats: RoomView['seats'] = Array.from({ length: room.settings.maxSeats }, () => null);
  for (const m of players(room)) if (m.seat !== null) seats[m.seat] = memberView(room, m);
  return {
    code: room.code,
    status: room.status,
    startsAt: room.startsAt,
    settings: room.settings,
    seats,
    spectators: spectators(room).map((m) => memberView(room, m)),
  };
}

/** The caller's place in the room; the gateway adds the chat history. */
export function joinedAs(room: RoomState, identityId: string): Omit<RoomJoined, 'chat'> | null {
  const member = findByIdentity(room, identityId);
  return member
    ? { room: view(room), you: { memberId: member.memberId, role: member.role } }
    : null;
}
