// Public API of the game engine. Pure TypeScript: no I/O, no framework imports,
// no clock and no unseeded randomness (enforced by the engine ESLint rules).
// Built in steps; see docs/ENGINE_PLAN.md section 10.
export const ENGINE_VERSION = '0.1.0';
/**
 * Saved games record this number (docs/PERSISTENCE_PLAN.md P6). Bump it with any rule change
 * that would make an old move log replay differently; older games then show their results
 * but not their replay.
 */
export const RULES_VERSION = 1;

export {
  COMPANIES,
  DEFAULT_STARTING_CASH,
  LOT_SIZE,
  SHARES_PER_COMPANY,
  type CompanyConfig,
  type CompanyId,
} from './config/companies.js';
export {
  DEFAULT_HOUSE_RULES,
  DEFAULT_SETTINGS,
  MAX_WINDFALLS_LIMIT,
  PERIODS_MAX,
  PERIODS_MIN,
  STARTING_CASH_MAX,
  STARTING_CASH_MIN,
  type GameSettings,
  type HouseRules,
} from './config/settings.js';
export {
  BOT_LEVELS,
  chooseAction,
  expectedMovements,
  revealedMovements,
  worthChange,
  type BotLevel,
} from './bots/index.js';
export { applyAction, applyTimeout } from './core/apply.js';
export { createGame, PLAYERS_MAX, PLAYERS_MIN } from './core/create.js';
export {
  getLegalActions,
  waitingFor,
  type LegalActions,
  type PlayableWindfall,
  type Waiting,
} from './core/legal.js';
export {
  DECK,
  HAND_SIZE,
  WINDFALL_KINDS,
  cardById,
  type Card,
  type CardId,
  type WindfallKind,
} from './core/deck.js';
export { Rng, SEED_PATTERN, type RngState } from './core/rng.js';
export { currencyAmount } from './rules/resolution.js';
export {
  CHAIRMAN_SHARES,
  DIRECTOR_SHARES,
  companyRoles,
  type CompanyRoles,
} from './rules/roles.js';
export { finalResults, netWorth } from './rules/scoring.js';
export { TRADING_ROUNDS } from './rules/trading.js';
export { replay, type LogEntry, type ReplayResult } from './replay.js';
export { handsRevealed, projectEvents, projectForPlayer } from './view/project.js';
export type { CompanyView, PlayerView, SeatView } from './view/types.js';
export { LOAN_STOCK_AMOUNT, RIGHTS_PRICE, rightsEntitlement } from './rules/windfalls.js';
export type {
  Action,
  CompanyState,
  EngineError,
  EngineErrorCode,
  EngineEvent,
  EngineResult,
  GameState,
  Phase,
  GameOverPhase,
  HoldingSince,
  PlayerResult,
  PriceChange,
  PrivilegeSlot,
  PrivilegesPhase,
  Role,
  SuspensionSlot,
  SuspensionsPhase,
  TradingPhase,
  PlayerId,
  PlayerSetup,
  PlayerState,
  RightsIssueOffersPhase,
  RightsOffer,
} from './core/types.js';
