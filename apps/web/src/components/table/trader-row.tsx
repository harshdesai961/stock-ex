import { formatRupees, formatSignedRupees } from '@stock-ex/shared';
import type { CompanyId } from '@stock-ex/engine';
import { TraderAvatar } from '@/components/lobby/trader-desk';
import {
  companyConfig,
  turnIsUrgent,
  type CompanyView,
  type TraderView,
  type TurnClock,
} from '@/lib/table-view';
import { CompanyLogo, RoleRosette, ShareNotes } from './pieces';

/**
 * One trader as a compact row: avatar in their seat colour, name, connection, net-worth trend,
 * cash, worth, cards in hand, every holding as share notes with any Chairman / Director rosette,
 * and their last move. On a turn the row gets a red ring that follows its rounded corners and
 * blinks for the last ten seconds.
 */
export function TraderRow({
  trader,
  isYou,
  clock,
  companies,
}: {
  trader: TraderView;
  isYou: boolean;
  /** Present only for the trader whose turn it is. */
  clock: TurnClock | null;
  companies: readonly CompanyView[];
}) {
  const urgent = clock ? turnIsUrgent(clock) : false;
  const holdings = companies.filter((c) => (trader.holdings[c.id] ?? 0) > 0);
  const roleIn = (id: CompanyId) => {
    const company = companies.find((c) => c.id === id);
    if (company?.chairmanId === trader.id) return 'chairman' as const;
    if (company?.directorId === trader.id) return 'director' as const;
    return null;
  };
  const trend = trader.netWorthChange;
  return (
    <li
      className={`gt-trader seat-${trader.seat}${clock ? ' is-turn' : ''}${urgent ? ' is-urgent' : ''}${isYou ? ' is-you' : ''}`}
      aria-current={clock ? 'step' : undefined}
    >
      <span className="gt-tr-avatar">
        <TraderAvatar name={trader.name} tone={trader.seat} />
        {clock ? (
          <span className="gt-tr-clock">
            {clock.secondsLeft}s<span className="sr-only"> left in this turn</span>
          </span>
        ) : null}
      </span>

      <div className="gt-tr-main">
        <p className="gt-tr-top">
          <span className="gt-tr-name">{trader.name}</span>
          {isYou ? <span className="gt-tr-tag">You</span> : null}
          {trader.isBot ? <span className="gt-tr-tag">Bot</span> : null}
          {clock ? <span className="gt-tr-tag is-clock">On the clock</span> : null}
          <span className={`gt-tr-online ${trader.connected ? 'is-on' : 'is-off'}`}>
            {trader.connected ? 'Online' : 'Offline'}
          </span>
          <span className={`gt-trend ${trend > 0 ? 'is-up' : trend < 0 ? 'is-down' : 'is-flat'}`}>
            <span aria-hidden="true">{trend > 0 ? '▲ ' : trend < 0 ? '▼ ' : ''}</span>
            <span className="sr-only">Net worth this period </span>
            {formatSignedRupees(trend)}
          </span>
        </p>

        <dl className="gt-tr-money">
          <div>
            <dt>Cash</dt>
            <dd>{formatRupees(trader.cash)}</dd>
          </div>
          <div>
            <dt>Worth</dt>
            <dd>{formatRupees(trader.netWorth)}</dd>
          </div>
          <div>
            <dt>Cards</dt>
            <dd>{trader.cardsInHand}</dd>
          </div>
        </dl>

        {holdings.length > 0 ? (
          <ul className="gt-tr-holds" aria-label={`${trader.name}’s shares`}>
            {holdings.map((company) => {
              const role = roleIn(company.id);
              return (
                <li key={company.id} className="gt-hold">
                  <CompanyLogo id={company.id} className="gt-hold-logo" />
                  <span className="sr-only">{companyConfig(company.id).name}: </span>
                  <ShareNotes quantity={trader.holdings[company.id] ?? 0} exact={false} />
                  {role ? <RoleRosette role={role} size="sm" showTitle={false} /> : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="gt-tr-none">No shares yet</p>
        )}

        {trader.lastMove ? (
          <p className="gt-tr-last" title={trader.lastMove}>
            <span className="gt-tr-last-label">Last:</span> {trader.lastMove}
          </p>
        ) : null}
      </div>
    </li>
  );
}
