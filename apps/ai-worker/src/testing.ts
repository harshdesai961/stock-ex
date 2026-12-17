import {
  createGame,
  DEFAULT_SETTINGS,
  projectForPlayer,
  waitingFor,
  type GameState,
  type PlayerView,
} from '@stock-ex/engine';
import { redactView } from '@stock-ex/shared';

// Test helpers: a real engine game with server-style member ids and names, so the tests see
// exactly the views the server would send (after redaction).

export const MEMBERS = ['m_AAAAAAAAAAAA', 'm_BBBBBBBBBBBB', 'm_CCCCCCCCCCCC'] as const;
export const NAMES = ['Asha', 'Kabir', 'Meera'] as const;

export function newState(seed = '0123456789abcdef0123456789abcdef'): GameState {
  const created = createGame(
    { ...DEFAULT_SETTINGS, periods: 2 },
    MEMBERS.map((id, seat) => ({ id, seat, name: NAMES.at(seat) ?? id, isBot: false })),
    seed,
  );
  if (!created.ok) throw new Error(created.error.message);
  return created.state;
}

/** The redacted view of whoever the game waits on. */
export function turnView(state: GameState = newState()): PlayerView {
  const id = waitingFor(state)?.playerIds[0];
  if (!id) throw new Error('nobody to move');
  return redactView(projectForPlayer(state, id));
}
