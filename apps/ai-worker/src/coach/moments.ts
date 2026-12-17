import { CHAIRMAN_SHARES, COMPANIES, DIRECTOR_SHARES, type CompanyId } from '@stock-ex/engine';
import { formatNumber } from '@stock-ex/shared';
import { byCompany, byPlayer } from '../records.js';
import type { GameSummary } from './summary.js';

// The coach's `find moments` step (spec 9.4): deterministic picks from the summary. Each moment
// carries its facts as text (every number the review may use) and a query for the rule behind it.

export type MomentKind =
  'best-period' | 'worst-period' | 'sold-before-rise' | 'bought-before-fall' | 'missed-role';

export interface Moment {
  readonly kind: MomentKind;
  readonly period: number;
  /** Rupees gained, lost or missed; sorts the moments. */
  readonly size: number;
  readonly facts: string;
  readonly ruleQuery: string;
}

const NAMES = new Map(COMPANIES.map((c) => [c.id, c.name]));
const name = (id: CompanyId) => NAMES.get(id) ?? id;
const rupees = (n: number) => `₹${formatNumber(Math.abs(n))}`;

export function findMoments(summary: GameSummary, playerId: string, max = 5): Moment[] {
  const moments: Moment[] = [];
  const swings = summary.periods.map((p) => ({
    period: p.period,
    change: (byPlayer(p.netWorthEnd, playerId) ?? 0) - (byPlayer(p.netWorthStart, playerId) ?? 0),
  }));
  const best = [...swings].sort((a, b) => b.change - a.change)[0];
  const worst = [...swings].sort((a, b) => a.change - b.change)[0];
  if (best && best.change > 0) {
    moments.push({
      kind: 'best-period',
      period: best.period,
      size: best.change,
      facts: `In period ${String(best.period)} your net worth rose by ${rupees(best.change)}.`,
      ruleQuery: 'end of period price movement reveal net worth',
    });
  }
  if (worst && worst.change < 0 && worst.period !== best?.period) {
    moments.push({
      kind: 'worst-period',
      period: worst.period,
      size: -worst.change,
      facts: `In period ${String(worst.period)} your net worth fell by ${rupees(worst.change)}.`,
      ruleQuery: 'end of period price movement cards sum',
    });
  }
  for (const trade of summary.trades.filter((t) => t.playerId === playerId)) {
    const close = summary.periods.find((p) => p.period === trade.period)?.closePrices[
      trade.companyId
    ];
    if (close === undefined) continue;
    const diff = (close - trade.price) * trade.qty;
    if (trade.side === 'SELL' && diff > 0) {
      moments.push({
        kind: 'sold-before-rise',
        period: trade.period,
        size: diff,
        facts: `In period ${String(trade.period)} you sold ${formatNumber(trade.qty)} ${name(trade.companyId)} at ₹${String(trade.price)}; it closed the period at ₹${String(close)}, ${rupees(diff)} more.`,
        ruleQuery: 'sell shares transactions price',
      });
    }
    if (trade.side === 'BUY' && diff < 0) {
      moments.push({
        kind: 'bought-before-fall',
        period: trade.period,
        size: -diff,
        facts: `In period ${String(trade.period)} you bought ${formatNumber(trade.qty)} ${name(trade.companyId)} at ₹${String(trade.price)}; it closed the period at ₹${String(close)}, ${rupees(diff)} less.`,
        ruleQuery: 'buy shares transactions price movement',
      });
    }
  }
  for (const period of summary.periods) {
    const holdings = byPlayer(period.holdings, playerId);
    if (!holdings) continue;
    for (const { id } of COMPANIES) {
      const held = byCompany(holdings, id);
      for (const [role, threshold] of [
        ['Chairman', CHAIRMAN_SHARES],
        ['Director', DIRECTOR_SHARES],
      ] as const) {
        const short = threshold - held;
        if (short > 0 && short <= 5_000) {
          moments.push({
            kind: 'missed-role',
            period: period.period,
            size: short * byCompany(period.closePrices, id) + 1,
            facts: `At the end of period ${String(period.period)} you held ${formatNumber(held)} ${name(id)}, ${formatNumber(short)} short of the ${formatNumber(threshold)} a ${role} needs.`,
            ruleQuery: `${role} privileges withdraw card holding threshold`,
          });
        }
      }
    }
  }
  return moments.sort((a, b) => b.size - a.size || a.period - b.period).slice(0, max);
}
