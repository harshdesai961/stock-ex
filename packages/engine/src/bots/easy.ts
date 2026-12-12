// Easy: mostly random legal moves, nudged slightly towards what its own cards favour.

import type { CompanyId } from '../config/companies.js';
import type { Rng } from '../core/rng.js';
import type { Action } from '../core/types.js';
import type { PlayerView } from '../view/types.js';
import { COMPANY_IDS, cardSum, me, pick, someLots } from './analysis.js';

/** Picks a company with weight 3 where `favoured` holds, else 1. */
function weightedCompany(
  ids: readonly CompanyId[],
  favoured: (id: CompanyId) => boolean,
  rng: Rng,
): CompanyId | undefined {
  const pool = ids.flatMap((id) => (favoured(id) ? [id, id, id] : [id]));
  return pick(pool, (n) => rng.int(n));
}

export function easyAction(view: PlayerView, rng: Rng): Action | null {
  const { legal } = view;
  const int = (n: number) => rng.int(n);
  const hand = me(view).hand ?? [];
  switch (legal.kind) {
    case 'NONE':
      return null;
    case 'TRADE': {
      const roll = rng.int(10);
      const windfall = pick(legal.windfalls, int);
      if (roll === 0 && windfall) {
        if (windfall.windfall === 'LOAN_STOCK_MATURED') {
          return { type: 'PLAY_LOAN_STOCK', cardId: windfall.cardId };
        }
        if (windfall.windfall === 'DEBENTURE') {
          const companyId = pick(windfall.companies, int);
          if (companyId) return { type: 'PLAY_DEBENTURE', cardId: windfall.cardId, companyId };
        } else {
          const option = pick(windfall.options, int);
          if (option) {
            return {
              type: 'PLAY_RIGHTS_ISSUE',
              cardId: windfall.cardId,
              companyId: option.companyId,
              qty: option.maxQty < 1_000 ? 0 : someLots(option.maxQty, int),
            };
          }
        }
      }
      const buyMax = new Map(Object.entries(legal.maxBuy));
      const sellMax = new Map(Object.entries(legal.maxSell));
      if (roll <= 5) {
        const ids = COMPANY_IDS.filter((id) => (buyMax.get(id) ?? 0) >= 1_000);
        const companyId = weightedCompany(ids, (id) => cardSum(hand, id) > 0, rng);
        if (companyId) {
          return { type: 'BUY', companyId, qty: someLots(buyMax.get(companyId) ?? 0, int) };
        }
      } else if (roll <= 8) {
        const ids = COMPANY_IDS.filter((id) => (sellMax.get(id) ?? 0) >= 1_000);
        const companyId = weightedCompany(ids, (id) => cardSum(hand, id) < 0, rng);
        if (companyId) {
          return { type: 'SELL', companyId, qty: someLots(sellMax.get(companyId) ?? 0, int) };
        }
      }
      return { type: 'PASS' };
    }
    case 'RIGHTS_OFFER':
      return { type: 'RIGHTS_OFFER', qty: rng.int(2) === 0 ? 0 : someLots(legal.maxQty, int) };
    case 'PRIVILEGES': {
      const choice = legal.choices[0];
      if (!choice) return null;
      return {
        type: 'PRIVILEGE',
        companyId: choice.companyId,
        cardId: pick([...choice.cardIds, null], int) ?? null,
      };
    }
    case 'SUSPENSION':
      return {
        type: 'SUSPEND',
        companyId: rng.int(2) === 0 ? null : (pick(COMPANY_IDS, int) ?? null),
      };
  }
}
