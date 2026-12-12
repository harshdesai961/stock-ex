import type { EngineEvent, PlayerView } from '@stock-ex/engine';

// Game contracts (spec 6), sent per socket. Every payload is built by the engine's projection
// for that socket's viewer, so no hand, seed or generator state of anyone else ever rides here.

/** `game:state`: your own view of the game (spectators get the view with every hand hidden). */
export interface GameStateMessage {
  view: PlayerView;
}

/**
 * `game:events`: what happened between two versions, projected for you, for animations.
 * `fromVersion` is null for the events that created the game.
 */
export interface GameEventsMessage {
  fromVersion: number | null;
  toVersion: number;
  events: EngineEvent[];
}
