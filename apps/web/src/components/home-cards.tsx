import { formatRupees } from '@stock-ex/shared';
import { History, Trophy } from 'lucide-react';
import Link from 'next/link';
import { DATE_TIME, leaderboard, listRecentGames, ordinal } from '@/lib/history';
import { getSession } from '@/lib/session';
import { PlayerAvatar } from './player-avatar';

const RECENT = 3;
const TOP = 5;

/**
 * The signed-in landing cards (docs/PERSISTENCE_PLAN.md 5.2): your last few games and the top
 * of this week's board. Nothing for guests, and nothing at all if the data can't be read: the
 * landing page must never fail because of them.
 */
export async function SignedInCards() {
  let data;
  try {
    const session = await getSession();
    if (!session) return null;
    const [games, board] = await Promise.all([
      listRecentGames(session.user.id, RECENT),
      leaderboard('week'),
    ]);
    data = { games, top: board?.entries.slice(0, TOP) ?? [] };
  } catch {
    return null;
  }

  return (
    <section
      aria-label="Your games and this week’s leaders"
      className="mx-auto max-w-6xl px-4 pt-10"
    >
      <div className="grid gap-6 md:grid-cols-2">
        <div className="panel p-5">
          <h2 className="flex items-center gap-2 text-xl text-sand-300">
            <History className="h-5 w-5 text-accent-400" aria-hidden="true" />
            Recent games
          </h2>
          {data.games.length === 0 ? (
            <p className="mt-2 text-sm text-ink-300">
              Finish a game while signed in and it shows up here, ready to replay.
            </p>
          ) : (
            <ul className="mt-3 space-y-2 text-sm">
              {data.games.map((g) => (
                <li key={g.id}>
                  <Link
                    href={`/history/${g.id}`}
                    className="flex justify-between gap-3 hover:text-accent-400"
                  >
                    <span>
                      <strong>
                        {ordinal(g.you.placement)} of {g.seats.length}
                      </strong>{' '}
                      · {DATE_TIME.format(g.finishedAt)}
                    </span>
                    <span className="tabular-nums">{formatRupees(g.you.finalNetWorth)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link
            href="/history"
            className="mt-4 inline-block text-sm underline hover:text-accent-400"
          >
            All your games and stats
          </Link>
        </div>
        <div className="panel p-5">
          <h2 className="flex items-center gap-2 text-xl text-sand-300">
            <Trophy className="h-5 w-5 text-accent-400" aria-hidden="true" />
            Top this week
          </h2>
          {data.top.length === 0 ? (
            <p className="mt-2 text-sm text-ink-300">
              No wins yet this week. Beat a friend to get on the board.
            </p>
          ) : (
            <ol className="mt-3 space-y-2 text-sm">
              {data.top.map((e) => (
                <li key={`${String(e.rank)}-${e.name}`} className="flex items-center gap-3">
                  <span className="w-5 text-right font-bold text-sand-300">{e.rank}</span>
                  <PlayerAvatar avatar={e.avatar} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{e.name}</span>
                  <span className="tabular-nums">
                    {e.wins} {e.wins === 1 ? 'win' : 'wins'}
                  </span>
                </li>
              ))}
            </ol>
          )}
          <Link
            href="/leaderboards"
            className="mt-4 inline-block text-sm underline hover:text-accent-400"
          >
            Full leaderboards
          </Link>
        </div>
      </div>
    </section>
  );
}
