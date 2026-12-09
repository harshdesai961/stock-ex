import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TablePreview } from '@/components/table/table-preview';
import { lobbyFontVariables } from '@/lib/lobby-fonts';
import '@/styles/table.css';

// /dev/table: the game table with sample data, for design work before the engine exists.
// Like the real game screen it fills the window with no site header or footer (the table has
// its own Home link). Development builds only; production answers 404.

export const metadata: Metadata = {
  title: 'Game table preview · stock-ex',
  robots: { index: false, follow: false },
};

export default function TablePreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    // No padding here: the table draws its own gutter (.gt-page in table.css).
    <main id="main" className={lobbyFontVariables}>
      <h1 className="sr-only">Game table preview</h1>
      <TablePreview />
    </main>
  );
}
