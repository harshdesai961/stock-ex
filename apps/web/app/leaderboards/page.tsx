import { leaderboardSchema, type Leaderboard } from '@stock-ex/shared';
import { Trophy } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PlayerAvatar } from '@/components/player-avatar';
import { SiteFooter, SiteHeader } from '@/components/site-chrome';
import { leaderboard } from '@/lib/history';

export const metadata: Metadata = {
  title: 'Leaderboards · stock-ex',
  description: 'The traders with the most wins this week and of all time.',
};

const TABS: { board: Leaderboard; label: string }[] = [
  { board: 'week', label: 'This week' },
  { board: 'all', label: 'All time' },
];

/**
 * /leaderboards (docs/PERSISTENCE_PLAN.md P3, P9): wins in games with two or more people seated,
 * this week (from Monday, India time) and of all time. Public: names, avatars and wins only.
 */
export default async function LeaderboardsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const parsed = leaderboardSchema.safeParse(params.board);
  const board: Leaderboard = parsed.success ? parsed.data : 'week';
  const data = await leaderboard(board);
  const active = TABS.find((t) => t.board === board)?.label ?? '';

  return (
    <>
      <SiteHeader />
      <main id="main" className="page-enter mx-auto max-w-3xl px-4 py-10">
        <h1 className="flex items-center gap-2 text-3xl break-words uppercase sm:text-4xl">
          <Trophy className="h-8 w-8 text-accent-400" aria-hidden="true" />
          Leaderboards
        </h1>
        <p className="mt-2 text-ink-300">
          Wins in games with at least two people at the table. Games against bots alone still count
          in your own stats.
        </p>

        <nav aria-label="Leaderboard" className="mt-6 flex gap-2">
          {TABS.map((t) => (
            <Link
              key={t.board}
              href={`/leaderboards?board=${t.board}`}
              aria-current={t.board === board ? 'page' : undefined}
              className={`btn-game px-4 py-2 ${t.board === board ? 'btn-primary' : 'btn-ghost'}`}
            >
              {t.label}
            </Link>
          ))}
        </nav>

        <section aria-label={active} className="panel mt-4 p-5">
          {data === null ? (
            <p className="text-ink-300">
              The leaderboard isn’t available right now. Try again soon.
            </p>
          ) : data.entries.length === 0 ? (
            <p className="text-ink-300">
              {board === 'week'
                ? 'No wins yet this week. Finish a game with a friend to get on the board.'
                : 'No wins yet. Finish a game with a friend to get on the board.'}
            </p>
          ) : (
            <ol className="space-y-2">
              {data.entries.map((e) => (
                <li key={`${String(e.rank)}-${e.name}`} className="flex items-center gap-3">
                  <span className="w-8 text-right font-bold text-sand-300 tabular-nums">
                    <span className="sr-only">Rank </span>
                    {e.rank}
                  </span>
                  <PlayerAvatar avatar={e.avatar} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-ink-100">{e.name}</span>
                  <span className="tabular-nums">
                    {e.wins} {e.wins === 1 ? 'win' : 'wins'}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
