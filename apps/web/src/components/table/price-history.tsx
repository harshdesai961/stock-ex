import { formatRupees, formatSignedRupees } from '@stock-ex/shared';
import { companyConfig, type CompanyView } from '@/lib/table-view';
import { CompanyLogo } from './pieces';

// Chart box: 800 × 170 (wide, like the dialog), with room for the axis labels along the bottom
// and the price scale on the left.
const xAt = (index: number, periods: number) => Math.round(56 + (index / periods) * 720);
const yAt = (value: number, top: number) => Math.round(150 - (value / top) * 138);

/**
 * Every company's price after each Bargain Period, like the price sheet in the rule book: a table
 * (the exact numbers) and a chart of all six lines (the shape). Future periods show a dash.
 */
export function PriceHistory({
  companies,
  periods,
}: {
  companies: readonly CompanyView[];
  periods: number;
}) {
  const columns = Array.from({ length: periods }, (_, i) => i + 1);
  const top = Math.max(...companies.flatMap((c) => c.history), 1);
  return (
    <div className="gt-history">
      <div className="gt-history-scroll">
        <table className="gt-history-table">
          <caption className="sr-only">
            Price of each company at the opening and after each period
          </caption>
          <thead>
            <tr>
              <th scope="col">Company</th>
              <th scope="col">Opening</th>
              {columns.map((p) => (
                <th key={p} scope="col">
                  Period {p}
                </th>
              ))}
              <th scope="col">Since opening</th>
            </tr>
          </thead>
          <tbody>
            {companies.map((company) => {
              const config = companyConfig(company.id);
              const change = company.price - config.openingPrice;
              return (
                <tr key={company.id}>
                  <th scope="row">
                    <span className="gt-history-name">
                      <CompanyLogo id={company.id} className="gt-history-logo" />
                      {config.name}
                    </span>
                  </th>
                  <td>{formatRupees(config.openingPrice)}</td>
                  {columns.map((p) => {
                    const price = company.history.at(p);
                    const before = company.history.at(p - 1);
                    if (price === undefined || before === undefined) {
                      return (
                        <td key={p} className="is-future">
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">Not played yet</span>
                        </td>
                      );
                    }
                    const move = price - before;
                    return (
                      <td key={p}>
                        <span className="gt-history-price">{formatRupees(price)}</span>
                        <span
                          className={`gt-history-move ${move > 0 ? 'is-up' : move < 0 ? 'is-down' : 'is-flat'}`}
                        >
                          <span aria-hidden="true">{move > 0 ? '▲' : move < 0 ? '▼' : '■'}</span>
                          {formatSignedRupees(move)}
                        </span>
                      </td>
                    );
                  })}
                  <td
                    className={`gt-history-total ${change > 0 ? 'is-up' : change < 0 ? 'is-down' : 'is-flat'}`}
                  >
                    {formatSignedRupees(change)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <figure className="gt-history-chart">
        <svg viewBox="0 0 800 170" aria-hidden="true">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const y = yAt(top * f, top);
            return (
              <g key={f}>
                <line className="gt-history-grid" x1="48" x2="790" y1={y} y2={y} />
                <text className="gt-history-axis" x="42" y={y + 3} textAnchor="end">
                  {formatRupees(Math.round(top * f))}
                </text>
              </g>
            );
          })}
          {['Open', ...columns.map((p) => `P${p}`)].map((label, i) => (
            <text
              key={label}
              className="gt-history-axis"
              x={xAt(i, periods)}
              y="166"
              textAnchor="middle"
            >
              {label}
            </text>
          ))}
          {companies.map((company) => (
            // One shared scale, so the companies compare directly.
            <polyline
              key={company.id}
              className={`gt-history-line co-${company.id}`}
              points={company.history.map((v, i) => `${xAt(i, periods)},${yAt(v, top)}`).join(' ')}
            />
          ))}
        </svg>
        <figcaption className="gt-history-legend">
          {companies.map((company) => (
            <span key={company.id} className={`co-${company.id}`}>
              <i aria-hidden="true" />
              {companyConfig(company.id).name}
            </span>
          ))}
        </figcaption>
      </figure>
    </div>
  );
}
