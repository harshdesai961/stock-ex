import {
  applyAction,
  createGame,
  DEFAULT_SETTINGS,
  projectEvents,
  projectForPlayer,
  type EngineEvent,
  type GameState,
  type PlayerSetup,
} from '@stock-ex/engine';
import type {
  GameEventsMessage,
  GameStateMessage,
  RoomMemberView,
  RoomView,
} from '@stock-ex/shared';

// Real games for the web tests: the engine builds the state and the projection, exactly as the
// server does, so the mapper and store are tested against what really arrives.

export const SEED = '0123456789abcdef0123456789abcdef';
export const PLAYERS: PlayerSetup[] = [
  { id: 'asha', seat: 0, name: 'Asha', isBot: false },
  { id: 'kabir', seat: 1, name: 'Kabir', isBot: false },
  { id: 'bot-1', seat: 2, name: 'Medium bot', isBot: true },
];

export function newGame(): { state: GameState; events: readonly EngineEvent[] } {
  const created = createGame(DEFAULT_SETTINGS, PLAYERS, SEED);
  if (!created.ok) throw new Error(created.error.message);
  return created;
}

/** The player whose trading turn it is. */
export function turnPlayer(state: GameState): string {
  if (state.phase.kind !== 'TRADING') throw new Error('Not trading');
  const { turnSeat } = state.phase;
  const player = state.players.find((p) => p.seat === turnSeat);
  if (!player) throw new Error('No player on the turn seat');
  return player.id;
}

/** The player on turn buys 1,000 Sanjeevani Pharma (C1). */
export function buyC1(state: GameState) {
  const buyer = turnPlayer(state);
  const result = applyAction(
    state,
    buyer,
    { type: 'BUY', companyId: 'C1', qty: 1_000 },
    state.version,
  );
  if (!result.ok) throw new Error(result.error.message);
  return { buyer, state: result.state, events: result.events };
}

export function stateMessage(
  state: GameState,
  viewer: string | null,
  extra: Partial<Omit<GameStateMessage, 'view'>> = {},
): GameStateMessage {
  return {
    view: projectForPlayer(state, viewer),
    startedAt: null,
    timer: null,
    control: Object.fromEntries(
      state.players.map((p) => [p.id, p.isBot ? ('bot' as const) : ('human' as const)]),
    ),
    ...extra,
  };
}

export function eventsMessage(
  events: readonly EngineEvent[],
  fromVersion: number | null,
  toVersion: number,
  viewer: string | null,
): GameEventsMessage {
  return { fromVersion, toVersion, events: projectEvents(events, viewer) };
}

function member(p: PlayerSetup, connected: boolean): RoomMemberView {
  return {
    memberId: p.id,
    name: p.name,
    kind: p.isBot ? 'bot' : 'guest',
    botLevel: p.isBot ? 'medium' : null,
    isHost: p.seat === 0,
    connected,
  };
}

/** The room as `room:state` would show it; `offline` lists members who dropped. */
export function roomView(
  offline: readonly string[] = [],
  watching: readonly string[] = [],
): RoomView {
  return {
    code: 'ABCDE',
    status: 'playing',
    startsAt: null,
    settings: {
      maxSeats: 4,
      visibility: 'private',
      accountsOnly: false,
      periods: DEFAULT_SETTINGS.periods,
      startingCash: DEFAULT_SETTINGS.startingCash,
      turnSeconds: 45,
      houseRules: { ...DEFAULT_SETTINGS.houseRules },
    },
    seats: PLAYERS.map((p) => member(p, !offline.includes(p.id))),
    spectators: watching.map((name, i) => ({
      memberId: `watcher-${i}`,
      name,
      kind: 'guest',
      botLevel: null,
      isHost: false,
      connected: true,
    })),
  };
}
