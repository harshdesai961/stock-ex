// The anti-cheat boundary: the only way game state leaves the engine.
//
// Every field is copied in on purpose (an allowlist), so a secret added to GameState later stays
// hidden until someone decides to show it. Never shown before Game Over: other players' hands
// before the reveal, the generator state (never) and the seed.

import { getLegalActions, waitingFor } from '../core/legal.js';
import { companyOf, perCompany, playerById } from '../core/state.js';
import type { EngineEvent, GameState, PlayerId, PlayerState } from '../core/types.js';
import { companyRoles } from '../rules/roles.js';
import { netWorth } from '../rules/scoring.js';
import type { PlayerView, SeatView } from './types.js';

/** Hands are public from the reveal until settlement empties them. */
export function handsRevealed(state: GameState): boolean {
  return state.phase.kind === 'PRIVILEGES' || state.phase.kind === 'SUSPENSIONS';
}

function seatView(state: GameState, player: PlayerState, viewerId: PlayerId | null): SeatView {
  const visible = player.id === viewerId || handsRevealed(state);
  return {
    id: player.id,
    seat: player.seat,
    name: player.name,
    isBot: player.isBot,
    cash: player.cash,
    holdings: player.holdings,
    netWorth: netWorth(state, player),
    handSize: player.hand.length,
    hand: visible ? player.hand : null,
  };
}

/**
 * What `viewer` may see. Pass null for a spectator; an id that is not seated also gets the
 * spectator view, so a mistake fails closed.
 */
export function projectForPlayer(state: GameState, viewer: PlayerId | null): PlayerView {
  const viewerId = viewer !== null && playerById(state, viewer) ? viewer : null;
  return {
    viewerId,
    version: state.version,
    settings: state.settings,
    period: state.period,
    startSeat: state.startSeat,
    phase: state.phase,
    waiting: waitingFor(state),
    companies: perCompany(({ id }) => ({
      id,
      ...companyOf(state, id),
      ...companyRoles(state, id),
    })),
    players: state.players.map((p) => seatView(state, p, viewerId)),
    legal: viewerId === null ? { kind: 'NONE' } : getLegalActions(state, viewerId),
    seed: state.phase.kind === 'GAME_OVER' ? state.seed : null,
  };
}

/**
 * The events `viewer` may see. Only PERIOD_STARTED is private: it keeps just the viewer's own
 * hand (none for a spectator). Every other event carries public facts only.
 */
export function projectEvents(
  events: readonly EngineEvent[],
  viewer: PlayerId | null,
): EngineEvent[] {
  return events.map((event) => {
    if (event.type !== 'PERIOD_STARTED') return event;
    const own = Object.entries(event.hands).filter(([id]) => id === viewer);
    return { ...event, hands: Object.fromEntries(own) };
  });
}
