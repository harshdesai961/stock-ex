import { COMPANIES, LOT_SIZE, SHARES_PER_COMPANY, type CompanyId } from '@stock-ex/engine';

// What the game screen draws: public facts for everyone, and a hand only for the player it
// belongs to. `toTableView` (game-mapper.ts) fills it from the server's `game:state`; the
// preview page at /dev/table fills it with sample data.

export type TablePhase =
  | 'TRADING'
  | 'RIGHTS_ISSUE_OFFERS'
  | 'REVEAL'
  | 'PRIVILEGES'
  | 'SUSPENSIONS'
  | 'SETTLEMENT'
  | 'GAME_OVER';

export interface CompanyView {
  readonly id: CompanyId;
  /** Current price in integer rupees; 0 means insolvent. */
  readonly price: number;
  /** Opening price, then the price after each settled period. */
  readonly history: readonly number[];
  readonly bankShares: number;
  readonly chairmanId: string | null;
  readonly directorId: string | null;
}

export interface TraderView {
  readonly id: string;
  readonly name: string;
  readonly seat: number;
  readonly cash: number;
  readonly netWorth: number;
  /** What the last settlement's price moves did to the shares held now (0 before the first). */
  readonly netWorthChange: number;
  readonly holdings: Readonly<Partial<Record<CompanyId, number>>>;
  readonly cardsInHand: number;
  readonly lastMove: string | null;
  readonly connected: boolean;
  readonly isBot: boolean;
  /** A Medium bot is playing this seat until its owner takes back control. */
  readonly afk: boolean;
}

export type WindfallKind = 'SHARE_SUSPENDED' | 'LOAN_STOCK_MATURED' | 'DEBENTURE' | 'RIGHTS_ISSUE';

export type CardView =
  | {
      readonly kind: 'price';
      readonly id: string;
      readonly companyId: CompanyId;
      readonly value: number;
    }
  | { readonly kind: 'currency'; readonly id: string; readonly up: boolean }
  | { readonly kind: 'windfall'; readonly id: string; readonly windfall: WindfallKind };

export interface TapeEntry {
  readonly id: string;
  readonly text: string;
  readonly tone: 'up' | 'down' | 'neutral';
  /** Seconds since the game started, for the time stamp. */
  readonly atSeconds: number;
}

export interface TurnClock {
  readonly traderId: string;
  readonly secondsLeft: number;
  readonly totalSeconds: number;
}

export interface TableView {
  readonly code: string;
  readonly period: number;
  readonly periods: number;
  /** Trading round, 1 to 3. */
  readonly round: number;
  readonly phase: TablePhase;
  readonly turn: TurnClock | null;
  readonly traders: readonly TraderView[];
  readonly companies: readonly CompanyView[];
  /** The viewer's trader id, or null for a spectator. */
  readonly youId: string | null;
  /** The viewer's own cards; null for spectators. */
  readonly hand: readonly CardView[] | null;
  /** Newest first. */
  readonly tape: readonly TapeEntry[];
  /** Seconds since the game started (the table clock). */
  readonly gameSeconds: number;
  /** Names of the people watching. */
  readonly spectators: readonly string[];
}

export function companyConfig(id: CompanyId) {
  const company = COMPANIES.find((c) => c.id === id);
  if (!company) throw new Error(`Unknown company ${id}`);
  return company;
}

/** Share-note denominations, largest first (the physical game's gold, red, blue and green). */
export const NOTE_DENOMINATIONS = [50_000, 10_000, 5_000, 1_000] as const;
export type NoteDenomination = (typeof NOTE_DENOMINATIONS)[number];

/** A holding as the fewest notes, like counting out change: 65,000 → 1 × 50K, 1 × 10K, 1 × 5K. */
export function shareNotes(quantity: number): { denomination: NoteDenomination; count: number }[] {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity % LOT_SIZE !== 0) {
    throw new Error(`Holdings must be a non-negative multiple of ${LOT_SIZE}`);
  }
  let left = quantity;
  const notes: { denomination: NoteDenomination; count: number }[] = [];
  for (const denomination of NOTE_DENOMINATIONS) {
    const count = Math.floor(left / denomination);
    if (count > 0) notes.push({ denomination, count });
    left -= count * denomination;
  }
  return notes;
}

/** The spec's warning colour for the bank's supply: under 15% of all shares left. */
export function bankIsLow(bankShares: number): boolean {
  return bankShares < SHARES_PER_COMPANY * 0.15;
}

/** The turn ring starts blinking for the last few seconds. */
export const TURN_WARNING_SECONDS = 10;
export function turnIsUrgent(clock: TurnClock): boolean {
  return clock.secondsLeft <= TURN_WARNING_SECONDS;
}

export function compactShares(quantity: number): string {
  return quantity % 1_000 === 0 ? `${quantity / 1_000}K` : String(quantity);
}

/**
 * Points for the area chart on a company tile, in a `width` × `height` box with `pad` around it.
 * The y axis always includes 0, so an insolvent company sits on the floor.
 */
export function chartPoints(
  history: readonly number[],
  width: number,
  height: number,
  pad = 4,
): { x: number; y: number }[] {
  const top = Math.max(...history, 1);
  const step = history.length > 1 ? (width - pad * 2) / (history.length - 1) : 0;
  return history.map((value, i) => ({
    x: Math.round((pad + i * step) * 10) / 10,
    y: Math.round((height - pad - (value / top) * (height - pad * 2)) * 10) / 10,
  }));
}

/** Change since the previous settled price; null before the first settlement. */
export function lastMove(company: CompanyView): number | null {
  const previous = company.history.at(-2);
  return previous === undefined ? null : company.price - previous;
}

/** The table clock and tape stamps: 7:05, or 1:02:05 past an hour. */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Who plays after the trader on the clock, in seat order. */
export function nextTraderId(view: Pick<TableView, 'turn' | 'traders'>): string | null {
  if (!view.turn || view.traders.length < 2) return null;
  const seats = [...view.traders].sort((a, b) => a.seat - b.seat);
  const i = seats.findIndex((t) => t.id === view.turn?.traderId);
  return i === -1 ? null : (seats[(i + 1) % seats.length]?.id ?? null);
}
