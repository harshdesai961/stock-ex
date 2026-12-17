import type {
  BotThoughtMessage,
  GameEventsMessage,
  GameStateMessage,
  HeadlinesMessage,
  RoomView,
} from '@stock-ex/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { toTableView } from './game-mapper';
import { describeEvent } from './game-tape';
import type { TableView, TapeEntry } from './table-view';

// One table's live game state (docs/WEB_APP_PLAN.md W5), fed by `game:state` and `game:events`,
// plus `game:headlines` and `game:botThought` when AI is on (docs/AI_PLAN.md A10). The page
// creates one store per room and drops it on leaving.

/** Tape lines kept; older ones scroll away. */
export const TAPE_LIMIT = 100;

export interface GameTableState {
  /** The latest `game:state`; null until the first arrives. */
  readonly message: GameStateMessage | null;
  /** Newest first, at most TAPE_LIMIT. */
  readonly tape: readonly TapeEntry[];
  /** Each trader's last move, by player id. */
  readonly lastMoves: Readonly<Record<string, string>>;
  /** `toVersion` of the last events added to the tape; -1 before any. */
  readonly eventsVersion: number;
  /** When the market opened (server clock, epoch ms); when this tab first saw the game if the
   * server didn't say. */
  readonly startedAt: number | null;
  /** Server clock minus this computer's clock, in ms (server-clock.ts). */
  readonly offset: number;
  /** Keeps a state unless it is older than the one held. Equal versions are kept: control
   * changes (AFK, take back control) arrive without a new game version. */
  readonly receiveState: (message: GameStateMessage) => void;
  /** Adds a batch to the tape once; a batch already seen is ignored. */
  readonly receiveEvents: (message: GameEventsMessage) => void;
  /** Headlines for the period's big movers; the model's replace the templates in place. */
  readonly receiveHeadlines: (message: HeadlinesMessage) => void;
  /** An AI bot's comment on its move, as a tape line. */
  readonly receiveThought: (message: BotThoughtMessage) => void;
  readonly setOffset: (offset: number) => void;
  /** Forgets the game (back to the lobby, or a rematch's countdown); keeps the clock offset. */
  readonly reset: () => void;
  /** Now on the server's clock. */
  readonly serverNow: () => number;
}

export type GameTableStore = StoreApi<GameTableState>;

/** `now` is this computer's clock; tests pass a fixed one. */
const EMPTY = {
  message: null,
  tape: [],
  lastMoves: {},
  eventsVersion: -1,
  startedAt: null,
} as const satisfies Partial<GameTableState>;

/** Seconds since the market opened, on the server's clock: the tape's time stamp. */
function secondsIn(state: GameTableState): number {
  const serverNow = state.serverNow();
  return Math.max(0, Math.floor((serverNow - (state.startedAt ?? serverNow)) / 1000));
}

export function createGameStore(now: () => number = Date.now): GameTableStore {
  return createStore<GameTableState>()((set, get) => ({
    ...EMPTY,
    offset: 0,

    reset: () => {
      set({ ...EMPTY });
    },

    serverNow: () => now() + get().offset,

    setOffset: (offset) => {
      set({ offset });
    },

    receiveState: (message) => {
      const { message: held, startedAt, serverNow } = get();
      if (held && message.view.version < held.view.version) return;
      set({ message, startedAt: message.startedAt ?? startedAt ?? serverNow() });
    },

    receiveHeadlines: ({ period, items }) => {
      const state = get();
      const atSeconds = secondsIn(state);
      const byId = new Map(state.tape.map((e) => [e.id, e]));
      const fresh: TapeEntry[] = [];
      for (const [i, item] of items.entries()) {
        const id = `h.${period}.${i}`;
        const text = `Headline: ${item.text}`;
        const held = byId.get(id);
        // A model headline keeps the template's place and time stamp.
        if (held) byId.set(id, { ...held, text });
        else fresh.push({ id, text, tone: 'neutral', atSeconds });
      }
      // The biggest mover's headline on top, like the order the server sends.
      const tape = [...fresh, ...state.tape.map((e) => byId.get(e.id) ?? e)];
      set({ tape: tape.slice(0, TAPE_LIMIT) });
    },

    receiveThought: ({ playerId, version, thought }) => {
      const state = get();
      const id = `t.${version}.${playerId}`;
      if (state.tape.some((e) => e.id === id)) return;
      const name = state.message?.view.players.find((p) => p.id === playerId)?.name ?? 'A trader';
      const entry: TapeEntry = {
        id,
        text: `${name}: “${thought}”`,
        tone: 'neutral',
        atSeconds: secondsIn(state),
      };
      set({ tape: [entry, ...state.tape].slice(0, TAPE_LIMIT) });
    },

    receiveEvents: ({ toVersion, events }) => {
      const state = get();
      if (toVersion <= state.eventsVersion) return;
      const names = new Map(state.message?.view.players.map((p) => [p.id, p.name]));
      for (const event of events) {
        if (event.type === 'GAME_STARTED') event.players.forEach((p) => names.set(p.id, p.name));
      }
      const nameOf = (id: string) => names.get(id) ?? 'A trader';

      const serverNow = state.serverNow();
      const startedAt = state.startedAt ?? serverNow;
      const atSeconds = Math.max(0, Math.floor((serverNow - startedAt) / 1000));
      const lastMoves = new Map(Object.entries(state.lastMoves));
      const added: TapeEntry[] = [];
      events
        .flatMap((event) => describeEvent(event, nameOf))
        .forEach((line, i) => {
          added.push({ id: `${toVersion}.${i}`, text: line.text, tone: line.tone, atSeconds });
          if (line.playerId && line.lastMove) lastMoves.set(line.playerId, line.lastMove);
        });

      set({
        eventsVersion: toVersion,
        startedAt,
        lastMoves: Object.fromEntries(lastMoves),
        tape: [...added.reverse(), ...state.tape].slice(0, TAPE_LIMIT),
      });
    },
  }));
}

/** What the table draws now; null until the first `game:state`. */
export function tableViewOf(
  state: GameTableState,
  code: string,
  room: RoomView | null,
): TableView | null {
  if (!state.message) return null;
  const serverNow = state.serverNow();
  return toTableView({
    code,
    message: state.message,
    room,
    tape: state.tape,
    lastMoves: state.lastMoves,
    serverNow,
    startedAt: state.startedAt ?? serverNow,
  });
}
