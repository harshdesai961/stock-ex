import { projectEvents, projectForPlayer, type EngineEvent } from '@stock-ex/engine';
import type { GameEventsMessage, GameStateMessage } from '@stock-ex/shared';
import type { GameSnapshot } from './game-store.js';

// The only way game state leaves the server (CLAUDE.md): one projection per viewer. A viewer is
// a seated member id, or null to watch; it is chosen from the socket's verified identity.

/**
 * The Socket.IO room for one viewer of a game. Each socket joins exactly one (RoomGateway
 * picks it from its seat), so a broadcast to it reaches that viewer's tabs on every server
 * without asking the other servers for their socket lists.
 */
export function viewerChannel(code: string, viewer: string | null): string {
  return viewer === null ? `game:${code}:watch` : `game:${code}:${viewer}`;
}

export function stateFor(snapshot: GameSnapshot, viewer: string | null): GameStateMessage {
  const { timer } = snapshot;
  return {
    view: projectForPlayer(snapshot.state, viewer),
    startedAt: snapshot.startedAt ?? null,
    timer: timer && {
      kind: timer.kind,
      playerIds: timer.playerIds,
      deadline: timer.deadline,
      totalSeconds: timer.totalMs / 1000,
    },
    control: Object.fromEntries(snapshot.seats.map((s) => [s.memberId, s.control])),
  };
}

export function eventsFor(
  events: readonly EngineEvent[],
  fromVersion: number | null,
  snapshot: GameSnapshot,
  viewer: string | null,
): GameEventsMessage {
  return { fromVersion, toVersion: snapshot.state.version, events: projectEvents(events, viewer) };
}
