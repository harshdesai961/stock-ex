// What a bot can work out from its own view. Pure functions of a PlayerView, so the M6 LLM bot
// can call the same ones as tools.

import { COMPANIES, type CompanyId } from '../config/companies.js';
import { DECK, HAND_SIZE, type Card } from '../core/deck.js';
import type { PlayerView, SeatView } from '../view/types.js';

export const COMPANY_IDS: readonly CompanyId[] = COMPANIES.map((c) => c.id);

/** Card values per company, for the largest-card estimates below. */
const LARGEST_CARD = new Map(COMPANIES.map((c) => [c.id, Math.max(...c.cardValues)]));

export const companyMap = <T>(f: (id: CompanyId) => T): Map<CompanyId, T> =>
  new Map(COMPANY_IDS.map((id) => [id, f(id)]));

/** The viewer's own seat; bots are only asked to move when they are seated. */
export function me(view: PlayerView): SeatView {
  const seat = view.players.find((p) => p.id === view.viewerId);
  if (!seat) throw new Error('Bots need a seated view.');
  return seat;
}

export const holding = (seat: SeatView, id: CompanyId): number =>
  new Map(Object.entries(seat.holdings)).get(id) ?? 0;

/** Chairman and Director of a company, from the view. */
export function rolesOf(view: PlayerView, id: CompanyId) {
  const company = new Map(Object.entries(view.companies)).get(id);
  return { chairmanId: company?.chairmanId ?? null, directorId: company?.directorId ?? null };
}

export const price = (view: PlayerView, id: CompanyId): number =>
  new Map(Object.entries(view.companies)).get(id)?.price ?? 0;

/** Sum of the price cards of one company in these cards. */
export function cardSum(cards: readonly Card[], id: CompanyId): number {
  return cards.reduce(
    (sum, c) => (c.kind === 'price' && c.companyId === id ? sum + c.value : sum),
    0,
  );
}

/** The most negative price card of a company in these cards, or 0 if none is negative. */
export function worstCard(cards: readonly Card[], id: CompanyId): number {
  return cards.reduce(
    (worst, c) => (c.kind === 'price' && c.companyId === id ? Math.min(worst, c.value) : worst),
    0,
  );
}

/** +10% currency cards minus −10% cards in these cards. */
export const currencyNet = (cards: readonly Card[]): number =>
  cards.reduce((n, c) => (c.kind === 'currency' ? n + (c.up ? 1 : -1) : n), 0);

/**
 * Share of the cards I can't see that sit in other players' hands: each company's cards (and the
 * currency cards) sum to zero, so the rest of the table is expected to hold −own × this.
 */
export function othersShare(view: PlayerView): number {
  return (HAND_SIZE * (view.players.length - 1)) / (DECK.length - HAND_SIZE);
}

/**
 * Expected price movement per company this period. Medium trusts its own cards; Hard (card
 * counting) also expects the rest of the table to hold the opposite of its cards, in proportion.
 */
export function expectedMovements(view: PlayerView, countCards: boolean): Map<CompanyId, number> {
  const hand = me(view).hand ?? [];
  const keep = countCards ? 1 - othersShare(view) : 1;
  return companyMap((id) => cardSum(hand, id) * keep);
}

/** A typical most-negative card in other hands, for the value of withdrawing one as Chairman. */
export const typicalWorstCard = (id: CompanyId): number => (LARGEST_CARD.get(id) ?? 0) / 2;

/** Exact movements once every hand is revealed (privileges and suspensions). */
export function revealedMovements(view: PlayerView): Map<CompanyId, number> {
  const cards = view.players.flatMap((p) => p.hand ?? []);
  return companyMap((id) => cardSum(cards, id));
}

/** Change in a seat's net worth if these movements settle (prices never go below 0). */
export function worthChange(
  view: PlayerView,
  seat: SeatView,
  movements: ReadonlyMap<CompanyId, number>,
): number {
  return COMPANY_IDS.reduce((sum, id) => {
    const now = price(view, id);
    const next = Math.max(0, now + (movements.get(id) ?? 0));
    return sum + holding(seat, id) * (next - now);
  }, 0);
}

/** Uniform pick; undefined only for an empty list. */
export const pick = <T>(items: readonly T[], int: (n: number) => number): T | undefined =>
  items.length === 0 ? undefined : items[int(items.length)];

/** A random multiple of 1,000 from 1,000 up to `max` (0 when max is below 1,000). */
export const someLots = (max: number, int: (n: number) => number): number =>
  max < 1_000 ? 0 : (1 + int(Math.floor(max / 1_000))) * 1_000;
