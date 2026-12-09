/**
 * Space reserved for a display ad, at a fixed size so nothing on the table moves when an ad loads
 * (no layout shift). Always labelled, and placed away from game controls so no one clicks it by
 * accident (AdSense placement policy). The AdSense tag goes in here once the site is approved and
 * the consent banner exists; until then it is an empty, labelled box. Paid tiers pass no slot.
 *
 * Sizes: 'rail' is the wide-screen column outside the table (160 × 600 or 300 × 600);
 * 'panel' is a 100 px responsive unit inside the traders column on smaller desktops.
 */
export function AdSlot({ size }: { size: 'rail' | 'panel' }) {
  return (
    <aside className={`gt-ad gt-ad-${size}`} aria-label="Advertisement">
      <span className="gt-ad-label">Advertisement</span>
    </aside>
  );
}
