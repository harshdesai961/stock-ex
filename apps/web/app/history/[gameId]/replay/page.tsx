import { gameIdSchema } from '@stock-ex/shared';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { ReplayViewer } from '@/components/replay-viewer';
import { replayData } from '@/lib/history';
import { lobbyFontVariables } from '@/lib/lobby-fonts';
import { getSession } from '@/lib/session';
import '@/styles/table.css';

export const metadata: Metadata = {
  title: 'Replay · stock-ex',
  robots: { index: false, follow: false },
};

/**
 * /history/<id>/replay: the table, step by step (P7). The page loads the game only for an account
 * that had a seat in it; the browser then rebuilds it with the engine. Fills the window like the
 * live table.
 */
export default async function ReplayPage({ params }: { params: Promise<{ gameId: string }> }) {
  const session = await getSession();
  if (!session) redirect('/login');
  const id = gameIdSchema.safeParse((await params).gameId);
  if (!id.success) notFound();
  const data = await replayData(session.user.id, id.data);
  if (!data) notFound();
  if (!data.replayable) redirect(`/history/${data.gameId}`);
  return (
    <main id="main" className={lobbyFontVariables}>
      <h1 className="sr-only">Replay of a finished game</h1>
      <ReplayViewer data={data} />
    </main>
  );
}
