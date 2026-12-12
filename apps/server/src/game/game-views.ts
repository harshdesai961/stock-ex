import { projectEvents, projectForPlayer, type EngineEvent } from '@stock-ex/engine';
import type { GameEventsMessage, GameStateMessage } from '@stock-ex/shared';
import { viewerOf, type RoomState } from '../rooms/room-rules.js';
import type { GameSnapshot } from './game-store.js';

// The only way game state leaves the server (CLAUDE.md): each socket's own projection, chosen
// from its verified identity. Seated players see their own hand; everyone else watches.

export function stateFor(
  snapshot: GameSnapshot,
  room: RoomState,
  identityId: string,
): GameStateMessage {
  return { view: projectForPlayer(snapshot.state, viewerOf(room, identityId)) };
}

export function eventsFor(
  events: readonly EngineEvent[],
  fromVersion: number | null,
  snapshot: GameSnapshot,
  room: RoomState,
  identityId: string,
): GameEventsMessage {
  return {
    fromVersion,
    toVersion: snapshot.state.version,
    events: projectEvents(events, viewerOf(room, identityId)),
  };
}
