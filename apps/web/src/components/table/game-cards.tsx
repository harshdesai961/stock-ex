import { TrendingUp } from 'lucide-react';
import { companyConfig, type CardView, type WindfallKind } from '@/lib/table-view';
import { CompanyLogo } from './pieces';

const WINDFALLS: ReadonlyMap<WindfallKind, { title: string; text: string }> = new Map([
  [
    'SHARE_SUSPENDED',
    { title: 'Share Suspended', text: 'Freeze one company’s price at settlement.' },
  ],
  ['LOAN_STOCK_MATURED', { title: 'Loan Stock Matured', text: 'Collect ₹1,00,000 from the bank.' }],
  ['DEBENTURE', { title: 'Debenture', text: 'Cash in an insolvent company at its opening price.' }],
  ['RIGHTS_ISSUE', { title: 'Rights Issue', text: 'Buy extra shares at ₹10 each.' }],
]);

/** A decorative serial number that stays the same for the same card. */
function serialOf(id: string): string {
  // FNV-1a, so ids that differ by one letter still get far-apart numbers.
  let n = 0x811c9dc5;
  for (const ch of id) n = Math.imul(n ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return `#${String(n % 1000).padStart(3, '0')}`;
}

/** ▲ / ▼ and a real minus sign, so the value never relies on colour alone. */
function signed(value: number): string {
  if (value === 0) return '0';
  return value > 0 ? `+${value}` : `−${Math.abs(value)}`;
}

/** One card face, in the trade-ticket style: colour band, big value, punched holes, serial. */
export function GameCard({ card }: { card: CardView }) {
  if (card.kind === 'price') {
    const company = companyConfig(card.companyId);
    const up = card.value > 0;
    return (
      <article className={`gt-card co-${card.companyId}`}>
        <header className="gt-card-band">
          <CompanyLogo id={card.companyId} className="gt-card-logo" />
          <span className="gt-card-name">{company.name}</span>
        </header>
        <p className={`gt-card-value ${up ? 'is-up' : 'is-down'}`}>
          <span aria-hidden="true" className="gt-card-arrow">
            {up ? '▲' : '▼'}
          </span>
          <span className="sr-only">{up ? 'Up ' : 'Down '}</span>
          {signed(card.value)}
        </p>
        <p className="gt-card-unit">rupees a share</p>
        <footer className="gt-card-foot">
          <span>Price card</span>
          <span>{serialOf(card.id)}</span>
        </footer>
      </article>
    );
  }
  if (card.kind === 'currency') {
    return (
      <article className="gt-card gt-card-currency">
        <header className="gt-card-band">
          <span className="gt-card-name">Currency</span>
        </header>
        <p className={`gt-card-value ${card.up ? 'is-up' : 'is-down'}`}>
          <span aria-hidden="true" className="gt-card-arrow">
            {card.up ? '▲' : '▼'}
          </span>
          {card.up ? '+10%' : '−10%'}
        </p>
        <p className="gt-card-unit">{card.up ? 'on everyone’s cash' : 'off everyone’s cash'}</p>
        <footer className="gt-card-foot">
          <span>Currency</span>
          <span>{serialOf(card.id)}</span>
        </footer>
      </article>
    );
  }
  const windfall = WINDFALLS.get(card.windfall);
  return (
    <article className="gt-card gt-card-windfall" title={windfall?.text}>
      <header className="gt-card-band">
        <span className="gt-card-name">Windfall</span>
      </header>
      <p className="gt-card-title">{windfall?.title}</p>
      <p className="gt-card-text">{windfall?.text}</p>
      <footer className="gt-card-foot">
        <span>Windfall</span>
        <span>{serialOf(card.id)}</span>
      </footer>
    </article>
  );
}

/** The back of every card: newsprint with a red top, sunburst rays and the logo badge. */
export function CardBack() {
  return (
    <div className="gt-back" aria-hidden="true">
      <span className="gt-back-top">Market Extra!</span>
      <span className="gt-back-badge">
        <TrendingUp className="h-7 w-7" strokeWidth={2.5} />
      </span>
      <span className="gt-back-word">stock-ex</span>
    </div>
  );
}
