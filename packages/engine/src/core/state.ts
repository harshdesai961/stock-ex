// Small immutable helpers for reading and updating GameState. Lookups by company id live here,
// in one place, so the one lint exception for indexing by a checked id stays in this file.

import { COMPANIES, type CompanyConfig, type CompanyId } from '../config/companies.js';
import type {
  CompanyState,
  EngineError,
  EngineEvent,
  EngineResult,
  GameState,
  PlayerState,
} from './types.js';

const COMPANY_IDS: ReadonlySet<string> = new Set(COMPANIES.map((c) => c.id));

export function isCompanyId(value: unknown): value is CompanyId {
  return typeof value === 'string' && COMPANY_IDS.has(value);
}

/* eslint-disable security/detect-object-injection -- every id is a CompanyId, checked by type or isCompanyId */
export function companyOf(state: GameState, id: CompanyId): CompanyState {
  return state.companies[id];
}

export function holdingOf(player: PlayerState, id: CompanyId): number {
  return player.holdings[id];
}

export function withCompany(state: GameState, id: CompanyId, company: CompanyState): GameState {
  return { ...state, companies: { ...state.companies, [id]: company } };
}

export function withHolding(player: PlayerState, id: CompanyId, qty: number): PlayerState {
  return { ...player, holdings: { ...player.holdings, [id]: qty } };
}
/* eslint-enable security/detect-object-injection */

/** Builds a record with one entry per company, in config order. */
export function perCompany<T>(value: (company: CompanyConfig) => T): Record<CompanyId, T> {
  return Object.fromEntries(COMPANIES.map((c) => [c.id, value(c)])) as Record<CompanyId, T>;
}

export function withPlayer(state: GameState, player: PlayerState): GameState {
  return { ...state, players: state.players.map((p) => (p.id === player.id ? player : p)) };
}

export function playerById(state: GameState, id: string): PlayerState | undefined {
  return state.players.find((p) => p.id === id);
}

export function fail(code: EngineError['code'], message: string): EngineResult {
  return { ok: false, error: { code, message } };
}

export function ok(state: GameState, events: readonly EngineEvent[]): EngineResult {
  return { ok: true, state, events };
}
