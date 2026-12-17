import {
  COMPANIES,
  expectedMovements,
  formatNumber,
  type Action,
  type CompanyId,
  type PlayerView,
  type SeatView,
} from './engine-view.js';
import { byCompany } from '../records.js';

// The `observe` and `analyze` steps (spec 9.2). Everything here is a pure function of the bot's
// own view, the same helpers the heuristic bots use, so the model sees nothing a player at that
// seat could not see.

export const meOf = (view: PlayerView): SeatView | undefined =>
  view.players.find((p) => p.id === view.viewerId);

const signed = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;

/** Expected net-worth change of an action if prices move by `movements` (prices stop at 0). */
export function simulateAction(
  view: PlayerView,
  action: Action,
  movements: ReadonlyMap<CompanyId, number>,
): number {
  const next = (id: CompanyId) => {
    const price = byCompany(view.companies, id).price;
    return Math.max(0, price + (movements.get(id) ?? 0)) - price;
  };
  switch (action.type) {
    case 'BUY':
      return action.qty * next(action.companyId);
    case 'SELL':
      return -action.qty * next(action.companyId);
    case 'PLAY_RIGHTS_ISSUE':
      return action.qty * (view.companies[action.companyId].price + next(action.companyId) - 10);
    default:
      return 0;
  }
}

export interface Candidate {
  readonly action: Action;
  readonly label: string;
  readonly expected: number;
}

const half = (max: number) => Math.max(1_000, Math.floor(max / 2_000) * 1_000);

/** A short list of sensible moves with their expected value, for the model to choose from. */
export function candidates(
  view: PlayerView,
  movements: ReadonlyMap<CompanyId, number>,
): Candidate[] {
  const legal = view.legal;
  const list: Action[] = [];
  if (legal.kind === 'TRADE') {
    list.push({ type: 'PASS' });
    for (const { id } of COMPANIES) {
      const maxBuy = byCompany(legal.maxBuy, id);
      const maxSell = byCompany(legal.maxSell, id);
      if (maxBuy >= 1_000)
        list.push(
          { type: 'BUY', companyId: id, qty: maxBuy },
          { type: 'BUY', companyId: id, qty: half(maxBuy) },
        );
      if (maxSell >= 1_000) list.push({ type: 'SELL', companyId: id, qty: maxSell });
    }
    for (const w of legal.windfalls) {
      if (w.windfall === 'LOAN_STOCK_MATURED')
        list.push({ type: 'PLAY_LOAN_STOCK', cardId: w.cardId });
      if (w.windfall === 'DEBENTURE') {
        for (const companyId of w.companies)
          list.push({ type: 'PLAY_DEBENTURE', cardId: w.cardId, companyId });
      }
      if (w.windfall === 'RIGHTS_ISSUE') {
        for (const o of w.options) {
          list.push({
            type: 'PLAY_RIGHTS_ISSUE',
            cardId: w.cardId,
            companyId: o.companyId,
            qty: o.maxQty,
          });
        }
      }
    }
  } else if (legal.kind === 'RIGHTS_OFFER') {
    list.push({ type: 'RIGHTS_OFFER', qty: 0 });
    if (legal.maxQty >= 1_000) list.push({ type: 'RIGHTS_OFFER', qty: legal.maxQty });
  } else if (legal.kind === 'SUSPENSION') {
    list.push({ type: 'SUSPEND', companyId: null });
    for (const { id } of COMPANIES) list.push({ type: 'SUSPEND', companyId: id });
  }
  return list
    .map((action) => ({
      action,
      label: JSON.stringify(action),
      expected: simulateAction(view, action, movements),
    }))
    .sort((a, b) => b.expected - a.expected)
    .slice(0, 12);
}

const cardText = (view: PlayerView): string => {
  const hand = meOf(view)?.hand ?? [];
  return (
    hand
      .map((c) =>
        c.kind === 'price'
          ? `${c.companyId} ${c.value >= 0 ? '+' : ''}${String(c.value)}`
          : c.kind === 'currency'
            ? `currency ${c.up ? '+10%' : '−10%'}`
            : `windfall ${c.windfall}`,
      )
      .join(', ') || 'none'
  );
};

/** observe: a compact, label-only summary of the view for the prompt. */
export function observe(view: PlayerView): string {
  const me = meOf(view);
  const lines = [
    `Period ${String(view.period)} of ${String(view.settings.periods)}. Phase: ${view.phase.kind}. You must answer: ${view.legal.kind}.`,
    `Your cash: ${formatNumber(me?.cash ?? 0)} rupees. Your net worth: ${formatNumber(me?.netWorth ?? 0)}.`,
    `Your cards: ${cardText(view)}.`,
    'Companies (price per share; Chairman and Director by seat label):',
    ...COMPANIES.map(({ id, name }) => {
      const c = byCompany(view.companies, id);
      const label = (pid: string | null) =>
        view.players.find((p) => p.id === pid)?.name ?? 'nobody';
      return `- ${id} ${name}: price ${String(c.price)}, you hold ${formatNumber(me ? byCompany(me.holdings, id) : 0)}, Chairman ${label(c.chairmanId)}, Director ${label(c.directorId)}`;
    }),
    'Other players:',
    ...view.players
      .filter((p) => p.id !== view.viewerId)
      .map(
        (p) =>
          `- ${p.name}: cash ${formatNumber(p.cash)}, net worth ${formatNumber(p.netWorth)}, holdings ${COMPANIES.map(({ id }) => `${id} ${formatNumber(byCompany(p.holdings, id))}`).join(', ')}`,
      ),
  ];
  return lines.join('\n');
}

/** analyze: card-counting expectations and the best-looking candidates. */
export function analyze(view: PlayerView): { text: string; options: Candidate[] } {
  const movements = expectedMovements(view, true);
  const options = candidates(view, movements);
  const text = [
    `Expected price movement this period from card counting: ${COMPANIES.map(({ id }) => `${id} ${signed(movements.get(id) ?? 0)}`).join(', ')}.`,
    'Candidate moves with expected net-worth change if those movements happen:',
    ...options.map(
      (o) => `- ${o.label}: ${o.expected >= 0 ? '+' : ''}${formatNumber(Math.round(o.expected))}`,
    ),
  ];
  return { text: text.join('\n'), options };
}
