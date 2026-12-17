// The coach's `verify` step (spec 9.4): every number in a written review must appear in the
// facts it was given. A review that invents a figure is retried once, then replaced.

/** Numbers in text, with Indian or Western digit grouping removed: "₹1,20,000" → 120000. */
export function numbersIn(text: string): number[] {
  return (
    (text.match(/\d[\d,.]*/g) ?? [])
      // Drop grouping commas and a sentence's closing comma or full stop.
      .map((n) => Number(n.replace(/,/g, '').replace(/\.$/, '')))
      .filter((n) => Number.isFinite(n))
  );
}

/** The numbers that are not among the allowed ones (empty when the text passes). */
export function unsupportedNumbers(text: string, allowed: ReadonlySet<number>): number[] {
  return [...new Set(numbersIn(text))].filter((n) => !allowed.has(n));
}

/** Everything a review may mention: the facts' numbers plus seat and section numbering. */
export function allowedNumbers(
  facts: readonly string[],
  extra: readonly number[] = [],
): Set<number> {
  return new Set([...facts.flatMap(numbersIn), ...extra, 1, 2, 3, 4, 5, 6]);
}
