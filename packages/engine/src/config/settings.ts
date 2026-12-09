// Game settings the engine reads (rules.md sections 4 and 8). Room settings such as the turn
// timer, privacy and bots belong to the server. The server validates its input with Zod; the
// engine checks again, because it must never run a game it can't play correctly.

import { DEFAULT_STARTING_CASH } from './companies.js';

export interface HouseRules {
  /** `flat`: ±10% when the net is not 0. `scaled`: ±10% × |net|. */
  readonly currencyMode: 'flat' | 'scaled';
  /** Debenture pays the `opening` price, or the `lastNonZero` price before insolvency. */
  readonly debentureRedeemPrice: 'opening' | 'lastNonZero';
  /** false: the Director may only withdraw their own most negative card of that company. */
  readonly directorMayWithdrawAnyOwnCard: boolean;
  /** Most windfall cards one hand may be dealt; null means no limit (R10). */
  readonly maxWindfallsPerHand: number | null;
}

export interface GameSettings {
  /** Number of Bargain Periods. */
  readonly periods: number;
  /** Cash each player starts with, in rupees. */
  readonly startingCash: number;
  readonly houseRules: HouseRules;
}

export const PERIODS_MIN = 1;
export const PERIODS_MAX = 20;
export const STARTING_CASH_MIN = 600_000;
export const STARTING_CASH_MAX = 1_000_000;
export const MAX_WINDFALLS_LIMIT = 10;

export const DEFAULT_HOUSE_RULES: HouseRules = {
  currencyMode: 'flat',
  debentureRedeemPrice: 'opening',
  directorMayWithdrawAnyOwnCard: true,
  maxWindfallsPerHand: null,
};

export const DEFAULT_SETTINGS: GameSettings = {
  periods: 5,
  startingCash: DEFAULT_STARTING_CASH,
  houseRules: DEFAULT_HOUSE_RULES,
};

const CURRENCY_MODES: readonly string[] = ['flat', 'scaled'];
const REDEEM_PRICES: readonly string[] = ['opening', 'lastNonZero'];

const inRange = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

/** Returns what is wrong with the settings, or null when they are playable. */
export function settingsProblem(settings: GameSettings): string | null {
  const { periods, startingCash, houseRules } = settings;
  if (!inRange(periods, PERIODS_MIN, PERIODS_MAX)) {
    return `periods must be a whole number from ${PERIODS_MIN} to ${PERIODS_MAX}.`;
  }
  if (!inRange(startingCash, STARTING_CASH_MIN, STARTING_CASH_MAX)) {
    return `startingCash must be whole rupees from ${STARTING_CASH_MIN} to ${STARTING_CASH_MAX}.`;
  }
  if (!CURRENCY_MODES.includes(houseRules.currencyMode)) {
    return 'houseRules.currencyMode must be flat or scaled.';
  }
  if (!REDEEM_PRICES.includes(houseRules.debentureRedeemPrice)) {
    return 'houseRules.debentureRedeemPrice must be opening or lastNonZero.';
  }
  if (typeof houseRules.directorMayWithdrawAnyOwnCard !== 'boolean') {
    return 'houseRules.directorMayWithdrawAnyOwnCard must be true or false.';
  }
  const cap = houseRules.maxWindfallsPerHand;
  if (cap !== null && !inRange(cap, 0, MAX_WINDFALLS_LIMIT)) {
    return `houseRules.maxWindfallsPerHand must be null or 0 to ${MAX_WINDFALLS_LIMIT}.`;
  }
  return null;
}
