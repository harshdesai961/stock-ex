import { formatRupees, gameIdSchema } from '@stock-ex/shared';
import { Play } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { SiteFooter, SiteHeader } from '@/components/site-chrome';
import { DATE_TIME, ordinal, savedGame, seatName } from '@/lib/history';
import { getSession } from '@/lib/session';
import { RULES_VERSION } from '@stock-ex/engine';

export const metadata: Metadata = {
  title: 'Game results · stock-ex',
  robots: { index: false, follow: false },
};

/** /history/<id>: final standings and the seed. Not found unless you had a seat (principle 4). */
export default async function GameResultsPage({ params }: { params: Promise<{ gameId: string }> }) {
  const session = await getSession();
  if (!session) redirect('/login');
  const id = gameIdSchema.safeParse((await params).gameId);
  if (!id.success) notFound();
  const game = await savedGame(session.user.id, id.data);
  if (!game) notFound();
  const standings = [...game.seats].sort((a, b) => a.placement - b.placement || a.seat - b.seat);

  return (
    <>
      <SiteHeader />
      <main id="main" className="page-enter mx-auto max-w-3xl px-4 py-10">
        <p className="label text-sm uppercase">
          <Link href="/history" className="hover:text-accent-400">
            Match history
          </Link>
        </p>
        <h1 className="mt-1 text-4xl uppercase">You came {ordinal(game.you.placement)}</h1>
        <p className="mt-2 text-ink-300">
          <time dateTime={game.finishedAt.toISOString()}>{DATE_TIME.format(game.finishedAt)}</time>
          {' · '}
          {game.periods} {game.periods === 1 ? 'period' : 'periods'}
        </p>

        <section aria-labelledby="standings-heading" className="panel mt-6 p-5">
          <h2 id="standings-heading" className="text-xl text-sand-300">
            Final standings
          </h2>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-ink-300">
              <tr>
                <th scope="col" className="py-1 pr-2">
                  Place
                </th>
                <th scope="col" className="py-1 pr-2">
                  Trader
                </th>
                <th scope="col" className="py-1 pr-2 text-right">
                  Cash
                </th>
                <th scope="col" className="py-1 pr-2 text-right">
                  Shares
                </th>
                <th scope="col" className="py-1 text-right">
                  Net worth
                </th>
              </tr>
            </thead>
            <tbody>
              {standings.map((s) => (
                <tr key={s.seat} className={s.you ? 'font-bold text-accent-400' : ''}>
                  <td className="py-1 pr-2">{ordinal(s.placement)}</td>
                  <td className="py-1 pr-2">
                    {seatName(s)}
                    {s.you ? ' (you)' : ''}
                    {s.kind === 'bot' ? ' 🤖' : ''}
                  </td>
                  <td className="py-1 pr-2 text-right tabular-nums">{formatRupees(s.finalCash)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">
                    {formatRupees(s.finalNetWorth - s.finalCash)}
                  </td>
                  <td className="py-1 text-right tabular-nums">{formatRupees(s.finalNetWorth)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="replay-heading" className="panel mt-6 p-5">
          <h2 id="replay-heading" className="text-xl text-sand-300">
            Replay
          </h2>
          {game.rulesVersion === RULES_VERSION ? (
            <>
              <p className="mt-1 text-sm text-ink-300">
                Step through every move, with anyone’s cards face up.
              </p>
              <Link
                href={`/history/${game.id}/replay`}
                className="btn-game btn-primary mt-4 px-4 py-2"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                Watch the replay
              </Link>
            </>
          ) : (
            <p className="mt-1 text-sm text-ink-300">
              This game was played under older rules, so its replay is no longer available.
            </p>
          )}
          <p className="mt-4 text-sm break-all text-ink-300">
            Seed (check the deal yourself): <code className="text-ink-100">{game.seed}</code>
          </p>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
