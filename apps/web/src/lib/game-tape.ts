import { cardById, HAND_SIZE, type CompanyId, type EngineEvent } from '@stock-ex/engine';
import { formatNumber, formatRupees } from '@stock-ex/shared';
import { companyConfig, type TapeEntry, type WindfallKind } from './table-view';

// The Market Tape (spec 10): one line per thing that happened, from the events the server
// sends in `game:events`. Words only; every number comes from the event itself.

const WINDFALLS: Readonly<Record<WindfallKind, string>> = {
  SHARE_SUSPENDED: 'Share Suspended',
  LOAN_STOCK_MATURED: 'Loan Stock Matured',
  DEBENTURE: 'Debenture',
  RIGHTS_ISSUE: 'Rights Issue',
};

/** One tape line, plus the short "Last:" text for the trader who made the move. */
export interface TapeLine {
  readonly text: string;
  readonly tone: TapeEntry['tone'];
  readonly playerId?: string;
  readonly lastMove?: string;
}

const company = (id: CompanyId) => companyConfig(id).name;
const shares = (qty: number) => formatNumber(qty);
const role = (r: 'CHAIRMAN' | 'DIRECTOR') => (r === 'CHAIRMAN' ? 'Chairman' : 'Director');

function cardLabel(cardId: string): string {
  const card = cardById(cardId);
  if (card?.kind !== 'price') return 'a card';
  return `a ${card.value > 0 ? '+' : '−'}${Math.abs(card.value)} card`;
}

/** Tape lines for one event, oldest first; empty for bookkeeping events nobody needs to read. */
export function describeEvent(
  event: EngineEvent,
  nameOf: (playerId: string) => string,
): TapeLine[] {
  switch (event.type) {
    case 'GAME_STARTED':
      return [{ text: `The market opened with ${event.players.length} traders`, tone: 'neutral' }];
    case 'PERIOD_STARTED':
      return [{ text: `Period ${event.period} dealt: ${HAND_SIZE} cards each`, tone: 'neutral' }];
    case 'TRADE': {
      const verb = event.side === 'BUY' ? 'bought' : 'sold';
      const what = `${shares(event.qty)} ${company(event.companyId)} @ ${formatRupees(event.price)}`;
      return [
        {
          text: `${nameOf(event.playerId)} ${verb} ${what}`,
          tone: event.side === 'BUY' ? 'up' : 'down',
          playerId: event.playerId,
          lastMove: `${event.side === 'BUY' ? 'Bought' : 'Sold'} ${what}`,
        },
      ];
    }
    case 'PASSED':
      return [
        {
          text: `${nameOf(event.playerId)} ${event.timedOut ? 'ran out of time and passed' : 'passed'}`,
          tone: 'neutral',
          playerId: event.playerId,
          lastMove: event.timedOut ? 'Timed out' : 'Passed',
        },
      ];
    case 'WINDFALL_PLAYED': {
      const card = WINDFALLS[event.windfall];
      const on = event.companyId ? ` on ${company(event.companyId)}` : '';
      return [
        {
          text: `${nameOf(event.playerId)} played ${card}${on}`,
          tone: 'neutral',
          playerId: event.playerId,
          lastMove: `Played ${card}`,
        },
      ];
    }
    case 'LOAN_STOCK_PAID':
      return [
        { text: `${nameOf(event.playerId)} collected ${formatRupees(event.amount)}`, tone: 'up' },
      ];
    case 'DEBENTURE_REDEEMED':
      return [
        {
          text: `${nameOf(event.playerId)} redeemed ${shares(event.qty)} ${company(event.companyId)} for ${formatRupees(event.total)}`,
          tone: 'up',
        },
      ];
    case 'RIGHTS_OFFERED':
      return [
        {
          text: `${nameOf(event.playerId)} may take up to ${shares(event.entitlement)} ${company(event.companyId)} rights`,
          tone: 'neutral',
        },
      ];
    case 'RIGHTS_TAKEN': {
      const what = `${shares(event.qty)} ${company(event.companyId)} rights @ ${formatRupees(event.price)}`;
      return [
        {
          text: `${nameOf(event.playerId)} took ${what}`,
          tone: 'up',
          playerId: event.playerId,
          lastMove: `Took ${what}`,
        },
      ];
    }
    case 'RIGHTS_DECLINED':
      return [
        {
          text: `${nameOf(event.playerId)} declined the ${company(event.companyId)} rights`,
          tone: 'neutral',
          playerId: event.playerId,
          lastMove: 'Declined the rights',
        },
      ];
    case 'TRADING_CLOSED':
      return [{ text: `Trading closed for period ${event.period}`, tone: 'neutral' }];
    case 'HANDS_REVEALED':
      return [{ text: 'Every hand is revealed', tone: 'neutral' }];
    case 'CARD_WITHDRAWN':
      return [
        {
          text: `${nameOf(event.playerId)}, ${role(event.role)} of ${company(event.companyId)}, withdrew ${cardLabel(event.cardId)}`,
          tone: 'neutral',
        },
      ];
    case 'PRIVILEGE_DECLINED':
      return [
        {
          text: `${nameOf(event.playerId)}, ${role(event.role)} of ${company(event.companyId)}, withdrew nothing`,
          tone: 'neutral',
        },
      ];
    case 'SUSPENSION_USED':
      return [
        {
          text: event.companyId
            ? `${nameOf(event.playerId)} suspended ${company(event.companyId)}: its price holds`
            : `${nameOf(event.playerId)} didn’t use Share Suspended`,
          tone: 'neutral',
        },
      ];
    case 'PRICES_SETTLED':
      return event.changes
        .filter((c) => c.from !== c.to)
        .map((c) => ({
          text: `${company(c.companyId)} ${c.to > c.from ? '▲' : '▼'} ${formatRupees(c.from)} → ${formatRupees(c.to)}`,
          tone: c.to > c.from ? 'up' : 'down',
        }));
    case 'CURRENCY_APPLIED':
      if (event.percent === 0) {
        return [{ text: 'The currency cards cancelled out', tone: 'neutral' }];
      }
      return [
        {
          text: `Currency ${event.percent > 0 ? '+' : '−'}${Math.abs(event.percent)}%: everyone’s cash ${event.percent > 0 ? 'rose' : 'fell'}`,
          tone: event.percent > 0 ? 'up' : 'down',
        },
      ];
    case 'INSOLVENCY_CHANGED':
      return [
        event.insolvent
          ? { text: `${company(event.companyId)} is insolvent`, tone: 'down' }
          : { text: `${company(event.companyId)} is trading again`, tone: 'up' },
      ];
    case 'GAME_OVER': {
      const winners = event.results.filter((r) => r.placement === 1).map((r) => nameOf(r.playerId));
      return [{ text: `Game over: ${winners.join(' and ')} won`, tone: 'neutral' }];
    }
    case 'ROLES_ASSIGNED':
    case 'MOVEMENTS_COMPUTED':
      return [];
  }
}
