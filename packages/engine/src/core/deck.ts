// The 108-card deck (rules.md section 3). Card ids are fixed and describe the card, so they
// reveal nothing about the shuffle: `C4:-15:2`, `FX:+:3`, `WF:DEBENTURE:1`.

import { COMPANIES, type CompanyId } from '../config/companies.js';

export type WindfallKind = 'SHARE_SUSPENDED' | 'LOAN_STOCK_MATURED' | 'DEBENTURE' | 'RIGHTS_ISSUE';

export const WINDFALL_KINDS = [
  'SHARE_SUSPENDED',
  'LOAN_STOCK_MATURED',
  'DEBENTURE',
  'RIGHTS_ISSUE',
] as const satisfies readonly WindfallKind[];

export type CardId = string;

export type Card =
  | {
      readonly id: CardId;
      readonly kind: 'price';
      readonly companyId: CompanyId;
      readonly value: number;
    }
  | { readonly id: CardId; readonly kind: 'currency'; readonly up: boolean }
  | { readonly id: CardId; readonly kind: 'windfall'; readonly windfall: WindfallKind };

export const HAND_SIZE = 10;
const COPIES_PER_PRICE_VALUE = 2;
const CURRENCY_CARDS_EACH_WAY = 4;
const COPIES_PER_WINDFALL = 2;

const signed = (value: number) => (value > 0 ? `+${value}` : `${value}`);

function buildDeck(): readonly Card[] {
  const cards: Card[] = [];
  for (const company of COMPANIES) {
    for (const value of company.cardValues) {
      for (let copy = 1; copy <= COPIES_PER_PRICE_VALUE; copy++) {
        cards.push({
          id: `${company.id}:${signed(value)}:${copy}`,
          kind: 'price',
          companyId: company.id,
          value,
        });
      }
    }
  }
  for (const up of [true, false]) {
    for (let copy = 1; copy <= CURRENCY_CARDS_EACH_WAY; copy++) {
      cards.push({ id: `FX:${up ? '+' : '-'}:${copy}`, kind: 'currency', up });
    }
  }
  for (const windfall of WINDFALL_KINDS) {
    for (let copy = 1; copy <= COPIES_PER_WINDFALL; copy++) {
      cards.push({ id: `WF:${windfall}:${copy}`, kind: 'windfall', windfall });
    }
  }
  return Object.freeze(cards.map((card) => Object.freeze(card)));
}

/** Every card in the game, in a fixed order. Each period shuffles a fresh copy. */
export const DECK: readonly Card[] = buildDeck();

const BY_ID: ReadonlyMap<CardId, Card> = new Map(DECK.map((card) => [card.id, card]));

export function cardById(id: CardId): Card | undefined {
  return BY_ID.get(id);
}
