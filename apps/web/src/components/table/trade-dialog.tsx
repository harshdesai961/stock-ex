'use client';

import { LOT_SIZE } from '@stock-ex/engine';
import { formatNumber, formatRupees } from '@stock-ex/shared';
import { useId, useState } from 'react';
import { companyConfig, type CompanyView } from '@/lib/table-view';
import { TableDialog } from './table-dialog';

// The trade dialog (spec 10): quantity by chips or slider, total and cash after. The most it
// offers is the server's own limit for this turn (its legal actions), never a local guess.

const CHIPS = [1_000, 5_000, 10_000] as const;

export interface TradeRequest {
  side: 'BUY' | 'SELL';
  company: CompanyView;
  /** The server's limit for this side and company. */
  maxQty: number;
  holding: number;
  cash: number;
}

function TradeForm({
  request,
  onConfirm,
}: {
  request: TradeRequest;
  onConfirm: (qty: number) => void;
}) {
  const { side, company, maxQty, holding, cash } = request;
  const [qty, setQty] = useState(Math.min(LOT_SIZE, maxQty));
  const sliderId = useId();
  const total = qty * company.price;
  const cashAfter = side === 'BUY' ? cash - total : cash + total;
  const verb = side === 'BUY' ? 'Buy' : 'Sell';

  if (maxQty < LOT_SIZE) {
    return (
      <p className="gt-form-note">
        {side === 'BUY' ? 'You can’t buy any right now.' : 'You have nothing to sell right now.'}
      </p>
    );
  }

  return (
    <form
      className="gt-form"
      onSubmit={(event) => {
        event.preventDefault();
        onConfirm(qty);
      }}
    >
      <dl className="gt-form-facts">
        <div>
          <dt>Price</dt>
          <dd>{formatRupees(company.price)}</dd>
        </div>
        <div>
          <dt>You hold</dt>
          <dd>{formatNumber(holding)}</dd>
        </div>
        <div>
          <dt>Bank has</dt>
          <dd>{formatNumber(company.bankShares)}</dd>
        </div>
        <div>
          <dt>Most you can {verb.toLowerCase()}</dt>
          <dd>{formatNumber(maxQty)}</dd>
        </div>
      </dl>

      <div className="gt-chips" role="group" aria-label="Quick amounts">
        {[...CHIPS.filter((c) => c < maxQty), maxQty].map((amount) => (
          <button
            key={amount}
            type="button"
            aria-pressed={qty === amount}
            onClick={() => {
              setQty(amount);
            }}
          >
            {amount === maxQty ? `Max ${formatNumber(amount)}` : formatNumber(amount)}
          </button>
        ))}
      </div>

      <label htmlFor={sliderId} className="gt-form-label">
        Shares: <b>{formatNumber(qty)}</b>
      </label>
      <input
        id={sliderId}
        type="range"
        min={LOT_SIZE}
        max={maxQty}
        step={LOT_SIZE}
        value={qty}
        onChange={(event) => {
          setQty(Number(event.target.value));
        }}
        className="gt-range"
      />

      <dl className="gt-form-facts is-sums">
        <div>
          <dt>{side === 'BUY' ? 'You pay' : 'You get'}</dt>
          <dd>{formatRupees(total)}</dd>
        </div>
        <div>
          <dt>Cash after</dt>
          <dd>{formatRupees(cashAfter)}</dd>
        </div>
      </dl>

      <button type="submit" className={`gt-btn ${side === 'BUY' ? 'is-buy' : 'is-sell'}`}>
        {verb} {formatNumber(qty)} {companyConfig(company.id).name}
      </button>
    </form>
  );
}

export function TradeDialog({
  request,
  onClose,
  onConfirm,
}: {
  request: TradeRequest | null;
  onClose: () => void;
  onConfirm: (qty: number) => void;
}) {
  const name = request ? companyConfig(request.company.id).name : '';
  return (
    <TableDialog
      open={request !== null}
      onClose={onClose}
      title={request ? `${request.side === 'BUY' ? 'Buy' : 'Sell'} ${name}` : 'Trade'}
    >
      {/* Keyed so the amount starts fresh for each trade. */}
      {request ? (
        <TradeForm
          key={`${request.side}-${request.company.id}-${String(request.maxQty)}`}
          request={request}
          onConfirm={onConfirm}
        />
      ) : null}
    </TableDialog>
  );
}
