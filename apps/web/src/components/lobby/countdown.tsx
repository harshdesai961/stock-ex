'use client';

import { useEffect, useState } from 'react';

// "Open the Market" (spec 6, G5): a short countdown everyone sees, on the server's clock. The
// host may cancel it; the room's next state moves everyone on to the table.

export function Countdown({
  startsAt,
  serverNow,
  onCancel,
}: {
  /** When the market opens (server clock, epoch ms). */
  startsAt: number;
  serverNow: () => number;
  onCancel?: (() => void) | undefined;
}) {
  const left = () => Math.max(0, Math.ceil((startsAt - serverNow()) / 1000));
  const [seconds, setSeconds] = useState(left);

  useEffect(() => {
    const timer = setInterval(() => {
      setSeconds(left());
    }, 200);
    return () => {
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restarts only for a new countdown
  }, [startsAt]);

  return (
    <div className="lt-countdown" role="dialog" aria-modal="true" aria-labelledby="countdown-title">
      <div className="lt-countdown-card">
        <h2 id="countdown-title" className="lt-countdown-title">
          The market opens in
        </h2>
        <p className="lt-countdown-number" aria-live="polite">
          {seconds > 0 ? seconds : 'Now'}
        </p>
        {onCancel ? (
          <button type="button" className="gt-btn is-plain" onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
    </div>
  );
}
