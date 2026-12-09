import { formatNumber, formatRupees, formatSignedRupees } from '@stock-ex/shared';
import { SHARES_PER_COMPANY } from '@stock-ex/engine';
import {
  bankIsLow,
  chartPoints,
  companyConfig,
  lastMove,
  type CompanyView,
} from '@/lib/table-view';
import { CompanyLogo, RoleRosette } from './pieces';

// The chart is drawn in a 100 × 100 box stretched to whatever space the tile has left, so the
// board can shrink to fit the screen. Lines and dots use non-scaling strokes, so stretching never
// thickens them; the price tag is HTML, placed in 5% steps (classes at-0 … at-20 in table.css).
const PLOT_RIGHT = 80;
const PLOT_PAD = 10;

function PriceArea({ company }: { company: CompanyView }) {
  const points = chartPoints(company.history, PLOT_RIGHT, 100, PLOT_PAD);
  const last = points.at(-1);
  if (!last) return null;
  const line = points.map((p) => `${p.x},${p.y}`).join(' ');
  const floor = 100 - PLOT_PAD;
  const area = `${points[0]?.x ?? 0},${floor} ${line} ${last.x},${floor}`;
  const move = lastMove(company) ?? 0;
  const tone = move > 0 ? 'is-up' : move < 0 ? 'is-down' : 'is-flat';
  const step = Math.min(20, Math.max(0, Math.round(last.y / 5)));
  return (
    <div className={`gt-chart ${tone}`}>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Price after each period: ${company.history.map((v) => formatRupees(v)).join(', ')}`}
      >
        <line
          className="gt-chart-floor"
          x1="0"
          x2="100"
          y1={floor}
          y2={floor}
          vectorEffect="non-scaling-stroke"
        />
        <polygon className="gt-chart-area" points={area} />
        <polyline className="gt-chart-line" points={line} vectorEffect="non-scaling-stroke" />
        {points.map((p, i) => (
          // A zero-length line with round caps draws a dot that stays round when stretched.
          <line
            key={i}
            className={i === points.length - 1 ? 'gt-chart-dot is-last' : 'gt-chart-dot'}
            x1={p.x}
            x2={p.x}
            y1={p.y}
            y2={p.y}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <span className={`gt-chart-tag at-${step}`} aria-hidden="true">
        {formatRupees(company.price)}
      </span>
    </div>
  );
}

/** Bank supply as a bar that turns red under 15%. */
function SupplyBar({ bankShares }: { bankShares: number }) {
  const width = Math.round((bankShares / SHARES_PER_COMPANY) * 100);
  const low = bankIsLow(bankShares);
  return (
    <div className={`gt-supply ${low ? 'is-low' : ''}`}>
      <p>
        Bank <b>{formatNumber(bankShares)}</b> left
        {low ? <span className="gt-supply-warn"> · low</span> : null}
      </p>
      <svg
        viewBox="0 0 100 8"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="gt-supply-bar"
      >
        <rect className="gt-supply-track" x="0" y="0" width="100" height="8" rx="4" />
        <rect className="gt-supply-fill" x="0" y="0" width={width} height="8" rx="4" />
      </svg>
    </div>
  );
}

export interface DeedActions {
  /** Why Buy is unavailable, or null when it can be pressed. */
  buyBlocked: string | null;
  sellBlocked: string | null;
  onBuy?: (() => void) | undefined;
  onSell?: (() => void) | undefined;
}

/**
 * One company on the Big Board, drawn as a property deed: colour band, price and last move, the
 * area chart of every settled period, the facts, who holds the privileges, and Buy / Sell.
 */
export function DeedTile({
  company,
  nameOf,
  actions,
}: {
  company: CompanyView;
  nameOf: (traderId: string) => string;
  actions: DeedActions;
}) {
  const config = companyConfig(company.id);
  const move = lastMove(company);
  const insolvent = company.price === 0;
  const high = Math.max(...company.history);
  const low = Math.min(...company.history);
  const headingId = `deed-${company.id}`;
  return (
    <article
      className={`gt-deed co-${company.id} ${insolvent ? 'is-insolvent' : ''}`}
      aria-labelledby={headingId}
    >
      <header className="gt-deed-band">
        <CompanyLogo id={company.id} className="gt-deed-logo" />
        <h3 id={headingId}>{config.name}</h3>
      </header>

      <div className="gt-deed-body">
        <div className="gt-deed-quote">
          <p className="gt-deed-price">{formatRupees(company.price)}</p>
          {move === null ? (
            <p className="gt-move is-flat">Opening</p>
          ) : (
            <p className={`gt-move ${move > 0 ? 'is-up' : move < 0 ? 'is-down' : 'is-flat'}`}>
              <span aria-hidden="true">{move > 0 ? '▲ ' : move < 0 ? '▼ ' : '■ '}</span>
              <span className="sr-only">Last period </span>
              {formatSignedRupees(move)}
            </p>
          )}
        </div>

        <div className="gt-chart-wrap">
          <PriceArea company={company} />
          {insolvent ? <span className="gt-stamp">Insolvent</span> : null}
        </div>

        <dl className="gt-facts">
          <div>
            <dt>Opened</dt>
            <dd>{formatRupees(config.openingPrice)}</dd>
          </div>
          <div>
            <dt>High / low</dt>
            <dd>
              {formatRupees(high)} / {formatRupees(low)}
            </dd>
          </div>
        </dl>

        <SupplyBar bankShares={company.bankShares} />

        <ul className="gt-deed-roles">
          {company.chairmanId ? (
            <li>
              <RoleRosette role="chairman" size="sm" showTitle={false} />
              <span className="gt-role-name">{nameOf(company.chairmanId)}</span>
            </li>
          ) : null}
          {company.directorId ? (
            <li>
              <RoleRosette role="director" size="sm" showTitle={false} />
              <span className="gt-role-name">{nameOf(company.directorId)}</span>
            </li>
          ) : null}
          {!company.chairmanId && !company.directorId ? (
            <li className="gt-deed-none">No Chairman or Director</li>
          ) : null}
        </ul>
      </div>

      <div className="gt-deed-actions">
        {insolvent ? (
          <p className="gt-deed-closed">
            Trading halted<span className="sr-only"> while insolvent</span>
          </p>
        ) : (
          <>
            <button
              type="button"
              className="gt-pill is-buy"
              disabled={actions.buyBlocked !== null}
              title={actions.buyBlocked ?? `Buy ${config.name}`}
              onClick={actions.onBuy}
            >
              <span aria-hidden="true">▲</span> Buy<span className="sr-only"> {config.name}</span>
            </button>
            <button
              type="button"
              className="gt-pill is-sell"
              disabled={actions.sellBlocked !== null}
              title={actions.sellBlocked ?? `Sell ${config.name}`}
              onClick={actions.onSell}
            >
              <span aria-hidden="true">▼</span> Sell<span className="sr-only"> {config.name}</span>
            </button>
          </>
        )}
      </div>
    </article>
  );
}
