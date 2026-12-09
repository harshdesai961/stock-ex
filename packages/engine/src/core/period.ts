// Seats and dealing (rules.md sections 4 and 5).

import type { HouseRules } from '../config/settings.js';
import { DECK, HAND_SIZE, type Card } from './deck.js';
import { shuffle, type Rng } from './rng.js';
import type { EngineEvent, PlayerState } from './types.js';

/** The players in turn order: the one in `seat` first, then clockwise (increasing seat, wrapping). */
export function clockwiseFrom<P extends { readonly seat: number }>(
  players: readonly P[],
  seat: number,
): P[] {
  const sorted = [...players].sort((a, b) => a.seat - b.seat);
  const start = sorted.findIndex((p) => p.seat === seat);
  if (start < 0) throw new RangeError(`No player sits in seat ${seat}.`);
  return [...sorted.slice(start), ...sorted.slice(0, start)];
}

/** The occupied seat after `seat`, clockwise. */
export function nextSeat(players: readonly { readonly seat: number }[], seat: number): number {
  const [current, next] = clockwiseFrom(players, seat);
  return (next ?? current ?? { seat }).seat;
}

/**
 * Shuffles a fresh 108-card deck and deals 10 cards to each player, one at a time, clockwise
 * from the starting seat. With a windfall cap, a card that would take a hand over it is set
 * aside and that player takes the next card instead (R10). Cards nobody gets are out for the
 * period. Returns the players (sorted by seat) holding their new hands.
 */
export function dealPeriod(
  players: readonly PlayerState[],
  startSeat: number,
  period: number,
  rng: Rng,
  houseRules: HouseRules,
): { players: PlayerState[]; event: EngineEvent } {
  const deck = shuffle(DECK, rng);
  const seats = clockwiseFrom(players, startSeat).map((player) => ({ player, hand: [] as Card[] }));
  const cap = houseRules.maxWindfallsPerHand;
  let next = 0;

  for (let round = 0; round < HAND_SIZE; round++) {
    for (const { hand } of seats) {
      const windfalls = hand.filter((card) => card.kind === 'windfall').length;
      let card = deck[next++];
      while (card && cap !== null && card.kind === 'windfall' && windfalls >= cap) {
        card = deck[next++];
      }
      // 108 cards cover 6 × 10 dealt plus all 8 windfalls set aside, so this can't happen.
      if (!card) throw new Error('The deck ran out while dealing.');
      hand.push(card);
    }
  }

  const dealt = seats
    .map(({ player, hand }) => ({ ...player, hand }))
    .sort((a, b) => a.seat - b.seat);
  const event: EngineEvent = {
    type: 'PERIOD_STARTED',
    period,
    startSeat,
    hands: Object.fromEntries(dealt.map((p) => [p.id, p.hand.map((card) => card.id)])),
  };
  return { players: dealt, event };
}
