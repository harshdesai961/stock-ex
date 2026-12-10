// Chairman and Director (rules.md section 6.1).
//
// Tie-break times are recorded in one place: after every accepted action, the engine compares
// each holding before and after (`trackHoldings`). Buy, sell, Debenture and Rights Issue never
// have to remember to do it.

import { COMPANIES, type CompanyId } from '../config/companies.js';
import { clockwiseFrom } from '../core/period.js';
import { holdingOf, perCompany } from '../core/state.js';
import type { GameState, HoldingSince, PlayerId, PlayerState } from '../core/types.js';

export const CHAIRMAN_SHARES = 100_000;
export const DIRECTOR_SHARES = 50_000;

/* eslint-disable security/detect-object-injection -- ids are CompanyIds from COMPANIES */
const sinceOf = (player: PlayerState, id: CompanyId): HoldingSince => player.since[id];
/* eslint-enable security/detect-object-injection */

export function startingSince(): Record<CompanyId, HoldingSince> {
  return perCompany(() => ({ held: 0, chairman: null }));
}

/**
 * Stamps every holding that this action changed with the action's sequence number (R2):
 * `held` on any change, `chairman` when it rises to 1,00,000 or more, cleared when it falls below.
 */
export function trackHoldings(before: GameState, after: GameState): GameState {
  const players = after.players.map((player) => {
    const old = before.players.find((p) => p.id === player.id);
    if (!old || COMPANIES.every(({ id }) => holdingOf(old, id) === holdingOf(player, id))) {
      return player;
    }
    const since = perCompany(({ id }) => {
      const was = holdingOf(old, id);
      const now = holdingOf(player, id);
      const prev = sinceOf(player, id);
      if (was === now) return prev;
      const chairman =
        now < CHAIRMAN_SHARES ? null : was < CHAIRMAN_SHARES ? after.seq : prev.chairman;
      return { held: after.seq, chairman };
    });
    return { ...player, since };
  });
  return { ...after, players };
}

export interface CompanyRoles {
  readonly chairmanId: PlayerId | null;
  readonly directorId: PlayerId | null;
}

/**
 * The Chairman holds 1,00,000 or more (first to get there wins a tie); the Director holds
 * 50,000 to 99,000 (largest holding wins, then whoever reached that holding first). Any remaining
 * tie goes to the first seat clockwise from the starting player, so the answer is always unique.
 */
export function companyRoles(state: GameState, companyId: CompanyId): CompanyRoles {
  const order = clockwiseFrom(state.players, state.startSeat);
  const rank = (p: PlayerState) => order.findIndex((o) => o.id === p.id);
  const held = (p: PlayerState) => holdingOf(p, companyId);

  const chairman = order
    .filter((p) => held(p) >= CHAIRMAN_SHARES)
    .sort(
      (a, b) =>
        held(b) - held(a) ||
        (sinceOf(a, companyId).chairman ?? Infinity) -
          (sinceOf(b, companyId).chairman ?? Infinity) ||
        rank(a) - rank(b),
    )[0];
  const director = order
    .filter((p) => held(p) >= DIRECTOR_SHARES && held(p) < CHAIRMAN_SHARES)
    .sort(
      (a, b) =>
        held(b) - held(a) ||
        sinceOf(a, companyId).held - sinceOf(b, companyId).held ||
        rank(a) - rank(b),
    )[0];
  return { chairmanId: chairman?.id ?? null, directorId: director?.id ?? null };
}

export function allRoles(state: GameState) {
  return COMPANIES.map(({ id }) => ({ companyId: id, ...companyRoles(state, id) }));
}
