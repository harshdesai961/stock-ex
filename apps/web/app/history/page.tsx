import { formatRupees } from '@stock-ex/shared';
import { History, Trophy } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { SiteFooter, SiteHeader } from '@/components/site-chrome';
import { DATE_TIME, historyPage, ordinal, seatName, statsOf } from '@/lib/history';
import { getSession } from '@/lib/session';

export const metadata: Metadata = {
  title: 'Match history · stock-ex',
  robots: { index: false },
};

/** /history: your stats and saved games (docs/PERSISTENCE_PLAN.md 5.2). Accounts only. */
export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, params] = await Promise.all([getSession(), searchParams]);
  if (!session) redirect('/login');
  const requested = Number(typeof params.page === 'string' ? params.page : '1');
  const page = Number.isInteger(requested) && requested >= 1 && requested <= 1000 ? requested : 1;
  const [{ games, more }, stats] = await Promise.all([
    historyPage(session.user.id, page),
    statsOf(session.user.id),
  ]);
  const played = stats?.gamesPlayed ?? 0;
  const tiles = [
    { label: 'Games', value: String(played) },
    { label: 'Wins', value: String(stats?.wins ?? 0) },
    {
      label: 'Win rate',
      value: played ? `${String(Math.round(((stats?.wins ?? 0) * 100) / played))}%` : '–',
    },
    {
      label: 'Average place',
      value: played ? ((stats?.placementSum ?? 0) / played).toFixed(1) : '–',
    },
    { label: 'Best net worth', value: played ? formatRupees(stats?.bestNetWorth ?? 0) : '–' },
  ];

  return (
    <>
      <SiteHeader />
      <main id="main" className="page-enter mx-auto max-w-4xl px-4 py-10">
        <p className="label text-sm uppercase">Your games</p>
        <h1 className="mt-1 flex items-center gap-2 text-3xl break-words uppercase sm:text-4xl">
          <History className="h-8 w-8 text-accent-400" aria-hidden="true" />
          Match history
        </h1>

        <section aria-labelledby="stats-heading" className="panel mt-6 p-5">
          <h2 id="stats-heading" className="text-xl text-sand-300">
            Your stats
          </h2>
          <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-5">
            {tiles.map((t) => (
              <div key={t.label}>
                <dt className="text-xs text-ink-300 uppercase">{t.label}</dt>
                <dd className="mt-1 text-2xl font-bold text-ink-100 tabular-nums">{t.value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-sm">
            <Link
              href="/leaderboards"
              className="inline-flex items-center gap-1 hover:text-accent-400"
            >
              <Trophy className="h-4 w-4" aria-hidden="true" />
              See the leaderboards
            </Link>
          </p>
        </section>

        <section aria-labelledby="games-heading" className="mt-8">
          <h2 id="games-heading" className="text-xl text-sand-300">
            Saved games
          </h2>
          {games.length === 0 ? (
            <p className="panel mt-3 p-5 text-ink-300">
              {page === 1
                ? 'No games yet. Finish a game while signed in and it appears here, ready to replay.'
                : 'No more games.'}
            </p>
          ) : (
            <ol className="mt-3 space-y-3">
              {games.map((g) => (
                <li key={g.id} className="panel flex flex-wrap items-center gap-x-6 gap-y-2 p-4">
                  <div className="min-w-40">
                    <p className="text-lg font-bold text-ink-100">
                      {ordinal(g.you.placement)} of {g.seats.length}
                    </p>
                    <p className="text-sm text-ink-300">
                      <time dateTime={g.finishedAt.toISOString()}>
                        {DATE_TIME.format(g.finishedAt)}
                      </time>
                      {' · '}
                      {g.periods} {g.periods === 1 ? 'period' : 'periods'}
                    </p>
                  </div>
                  <p className="text-sm">
                    Net worth{' '}
                    <span className="font-bold tabular-nums">
                      {formatRupees(g.you.finalNetWorth)}
                    </span>
                  </p>
                  <p className="min-w-0 flex-1 truncate text-sm text-ink-300">
                    With{' '}
                    {g.seats
                      .filter((s) => !s.you)
                      .map(seatName)
                      .join(', ')}
                  </p>
                  <Link
                    href={`/history/${g.id}`}
                    className="btn-game btn-ghost px-3 py-1.5 text-sm"
                  >
                    Results and replay
                  </Link>
                </li>
              ))}
            </ol>
          )}
          <nav aria-label="History pages" className="mt-4 flex gap-3">
            {page > 1 ? (
              <Link
                href={`/history?page=${String(page - 1)}`}
                className="btn-game btn-ghost px-3 py-1.5"
              >
                Newer games
              </Link>
            ) : null}
            {more ? (
              <Link
                href={`/history?page=${String(page + 1)}`}
                className="btn-game btn-ghost px-3 py-1.5"
              >
                Older games
              </Link>
            ) : null}
          </nav>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
