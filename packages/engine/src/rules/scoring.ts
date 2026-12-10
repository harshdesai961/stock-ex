// Winning (rules.md section 6.3): net worth = cash + Σ shares × final price.

import { COMPANIES } from '../config/companies.js';
import { companyOf, holdingOf, perCompany } from '../core/state.js';
import type { GameState, PlayerResult, PlayerState } from '../core/types.js';

export function netWorth(state: GameState, player: PlayerState): number {
  return COMPANIES.reduce(
    (sum, { id }) => sum + holdingOf(player, id) * companyOf(state, id).price,
    player.cash,
  );
}

/**
 * Highest net worth wins; equal net worth goes to more cash; players equal on both share the
 * placement (two players placed 1, the next placed 3). Best first, then by seat.
 */
export function finalResults(state: GameState): PlayerResult[] {
  const scored = state.players.map((player) => ({
    player,
    worth: netWorth(state, player),
  }));
  const beats = (a: (typeof scored)[number], b: (typeof scored)[number]) =>
    a.worth > b.worth || (a.worth === b.worth && a.player.cash > b.player.cash);
  return scored
    .map((entry) => ({
      playerId: entry.player.id,
      placement: 1 + scored.filter((other) => beats(other, entry)).length,
      cash: entry.player.cash,
      holdingsValue: perCompany(
        ({ id }) => holdingOf(entry.player, id) * companyOf(state, id).price,
      ),
      netWorth: entry.worth,
      seat: entry.player.seat,
    }))
    .sort((a, b) => a.placement - b.placement || a.seat - b.seat)
    .map(({ seat: _seat, ...result }) => result);
}
