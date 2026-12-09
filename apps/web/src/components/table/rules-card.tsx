import Link from 'next/link';

/** The rules on one card (spec 4, in our own words), with a link to the full manual. */
export function RulesCard() {
  return (
    <div className="gt-rules">
      <section>
        <h3>Your turn</h3>
        <p>
          One transaction a turn, three rounds a period: <b>Buy</b> or <b>Sell</b> in lots of 1,000
          shares at today’s price, play a <b>windfall</b>, or <b>Pass</b>. Prices don’t move while
          trading.
        </p>
      </section>
      <section>
        <h3>End of the period</h3>
        <ol>
          <li>Every hand is revealed.</li>
          <li>Chairmen and Directors may each withdraw one card of their company.</li>
          <li>Each company moves by the sum of its remaining cards (never below ₹0).</li>
          <li>Share Suspended can freeze one company’s price.</li>
          <li>Currency cards add or take 10% of everyone’s cash.</li>
        </ol>
      </section>
      <section>
        <h3>Chairman and Director</h3>
        <p>
          <b>Chairman:</b> 1,00,000 shares or more; removes the worst card of that company from all
          hands. <b>Director:</b> 50,000 to 99,000; removes one card of that company from their own
          hand.
        </p>
      </section>
      <section>
        <h3>Insolvent at ₹0</h3>
        <p>No buying, selling or rights issues for the next period. A rise brings it back.</p>
      </section>
      <section>
        <h3>Winning</h3>
        <p>After the last period: cash plus shares at final prices. Highest net worth wins.</p>
      </section>
      <p className="gt-rules-more">
        <Link href="/how-to-play" target="_blank" rel="noopener">
          Read the full manual (opens in a new tab)
        </Link>
      </p>
    </div>
  );
}
