import { formatNumber } from '@stock-ex/shared';
import type { CompanyId } from '@stock-ex/engine';
import { TABLE_ICON_PATHS, type TableIconName } from '@/lib/table-icons';
import { NOTE_DENOMINATIONS, compactShares, shareNotes } from '@/lib/table-view';

const ICONS = new Map<string, string>(Object.entries(TABLE_ICON_PATHS));

/** A game-icons.net silhouette in the current text colour. Decorative: a name is always nearby. */
export function TableIcon({ name, className }: { name: TableIconName; className?: string }) {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" focusable="false" className={className}>
      <path fill="currentColor" d={ICONS.get(name)} />
    </svg>
  );
}

/** The company's icon on its own colour (classes co-C1 … co-C6 in table.css). */
export function CompanyLogo({ id, className = '' }: { id: CompanyId; className?: string }) {
  return (
    <span className={`gt-logo co-${id} ${className}`}>
      <TableIcon name={id} />
    </span>
  );
}

const MAX_NOTES_SHOWN = 6;

/**
 * A holding as a pile of share notes: gold 50K, red 10K, blue 5K, green 1K, the fewest notes
 * that make the amount. The pile is decoration; the exact count beside it carries the meaning.
 */
export function ShareNotes({
  quantity,
  exact = true,
}: {
  quantity: number;
  /** Print 1,05,000 rather than 105K. */
  exact?: boolean;
}) {
  const notes = shareNotes(quantity).flatMap(({ denomination, count }) =>
    Array.from({ length: count }, () => denomination),
  );
  const hidden = notes.length - MAX_NOTES_SHOWN;
  return (
    <span className="gt-notes">
      <span className="gt-pile" aria-hidden="true">
        {notes.slice(0, MAX_NOTES_SHOWN).map((denomination, i, shown) => (
          // Notes overlap, so only the top one prints its value.
          <span
            key={i}
            className={`gt-note gt-note-${denomination / 1_000}k${i === shown.length - 1 ? '' : ' is-under'}`}
          >
            {denomination / 1_000}K
          </span>
        ))}
        {hidden > 0 ? <span className="gt-note-more">+{hidden}</span> : null}
      </span>
      <span className="gt-qty">
        {exact ? formatNumber(quantity) : compactShares(quantity)}
        <span className="sr-only"> shares</span>
      </span>
    </span>
  );
}

/** The denomination key, shown once above the traders. */
export function NoteKey() {
  return (
    <p className="gt-note-key">
      <span className="sr-only">Share notes: </span>
      {[...NOTE_DENOMINATIONS].reverse().map((denomination) => (
        <span key={denomination} className="gt-key-item">
          <span className={`gt-note gt-note-${denomination / 1_000}k`} aria-hidden="true">
            {denomination / 1_000}K
          </span>
          <span className="sr-only">{formatNumber(denomination)} shares</span>
        </span>
      ))}
    </p>
  );
}

export type RoleKind = 'chairman' | 'director';
export const ROLE_TITLE: Readonly<Record<RoleKind, string>> = {
  chairman: 'Chairman',
  director: 'Director',
};

/**
 * Chairman (gold, top hat) and Director (silver, briefcase) share one prize-rosette shape so they
 * read as a pair. The company's logo sits on the rosette's edge.
 */
export function RoleRosette({
  role,
  companyId,
  size = 'md',
  showTitle = true,
}: {
  role: RoleKind;
  companyId?: CompanyId | undefined;
  size?: 'sm' | 'md';
  showTitle?: boolean;
}) {
  const title = role === 'chairman' ? ROLE_TITLE.chairman : ROLE_TITLE.director;
  return (
    <span className={`gt-role gt-role-${size}`}>
      <span className={`gt-rosette is-${role}`} aria-hidden="true">
        <TableIcon name={role} className="gt-rosette-icon" />
        {companyId ? <CompanyLogo id={companyId} className="gt-rosette-co" /> : null}
      </span>
      <span className={showTitle ? 'gt-role-title' : 'sr-only'}>{title}</span>
    </span>
  );
}
