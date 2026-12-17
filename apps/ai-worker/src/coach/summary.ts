import {
  applyAction,
  applyTimeout,
  COMPANIES,
  createGame,
  netWorth,
  type CompanyId,
  type GameSettings,
  type GameState,
  type LogEntry,
  type PlayerId,
  type PlayerSetup,
} from '@stock-ex/engine';
import { byCompany } from '../records.js';

// The coach's `summarise` step (spec 9.4): a deterministic, model-free account of one finished
// game, rebuilt by replaying its log. After Game Over every hand and the seed are public, so
// nothing here is hidden information. Players appear by seat label only.

export interface PeriodRecord {
  readonly period: number;
  /** Prices when trading opened and after the reveal. */
  readonly openPrices: Readonly<Record<CompanyId, number>>;
  readonly closePrices: Readonly<Record<CompanyId, number>>;
  /** Per player id, after the reveal. */
  readonly holdings: Readonly<Record<PlayerId, Readonly<Record<CompanyId, number>>>>;
  readonly netWorthStart: Readonly<Record<PlayerId, number>>;
  readonly netWorthEnd: Readonly<Record<PlayerId, number>>;
}

export interface TradeRecord {
  readonly period: number;
  readonly playerId: PlayerId;
  readonly side: 'BUY' | 'SELL';
  readonly companyId: CompanyId;
  readonly qty: number;
  readonly price: number;
}

export interface GameSummary {
  readonly labels: Readonly<Record<PlayerId, string>>;
  readonly periods: readonly PeriodRecord[];
  readonly trades: readonly TradeRecord[];
  readonly final: readonly { playerId: PlayerId; placement: number; netWorth: number }[];
}

const prices = (state: GameState) =>
  Object.fromEntries(
    COMPANIES.map(({ id }) => [id, byCompany(state.companies, id).price]),
  ) as Record<CompanyId, number>;

const worths = (state: GameState) =>
  Object.fromEntries(state.players.map((p) => [p.id, netWorth(state, p)])) as Record<
    PlayerId,
    number
  >;

const holdingsOf = (state: GameState) =>
  Object.fromEntries(
    state.players.map((p) => [
      p.id,
      Object.fromEntries(COMPANIES.map(({ id }) => [id, byCompany(p.holdings, id)])) as Record<
        CompanyId,
        number
      >,
    ]),
  ) as Record<PlayerId, Record<CompanyId, number>>;

/** Replays the game entry by entry, recording each period's start and end. */
export function summarise(
  settings: GameSettings,
  players: readonly PlayerSetup[],
  seed: string,
  log: readonly LogEntry[],
): GameSummary {
  const created = createGame(settings, players, seed);
  if (!created.ok) throw new Error(`the game could not be set up: ${created.error.code}`);
  let state = created.state;
  const labels = Object.fromEntries(players.map((p) => [p.id, `Player ${String(p.seat + 1)}`]));
  const periods: PeriodRecord[] = [];
  const trades: TradeRecord[] = [];
  let open = { period: state.period, prices: prices(state), worth: worths(state) };
  for (const [at, entry] of log.entries()) {
    const result =
      entry.kind === 'TIMEOUT'
        ? applyTimeout(state, state.version)
        : applyAction(state, entry.playerId, entry.action, state.version);
    if (!result.ok) throw new Error(`log entry ${String(at)} was refused: ${result.error.code}`);
    for (const event of result.events) {
      if (event.type === 'TRADE') {
        trades.push({
          period: open.period,
          playerId: event.playerId,
          side: event.side,
          companyId: event.companyId,
          qty: event.qty,
          price: event.price,
        });
      }
    }
    const settled = result.events.some((e) => e.type === 'PRICES_SETTLED');
    state = result.state;
    if (settled) {
      periods.push({
        period: open.period,
        openPrices: open.prices,
        closePrices: prices(state),
        holdings: holdingsOf(state),
        netWorthStart: open.worth,
        netWorthEnd: worths(state),
      });
    }
    if (state.period !== open.period && state.phase.kind !== 'GAME_OVER') {
      open = { period: state.period, prices: prices(state), worth: worths(state) };
    }
  }
  if (state.phase.kind !== 'GAME_OVER') throw new Error('the game is not over');
  return {
    labels,
    periods,
    trades,
    final: state.phase.results.map((r) => ({
      playerId: r.playerId,
      placement: r.placement,
      netWorth: r.netWorth,
    })),
  };
}
