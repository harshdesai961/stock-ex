import { hasPassword } from '@stock-ex/db';
import { avatarOf, POLICY_VERSION } from '@stock-ex/shared';
import { Download, History, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { DeleteAccountForm, DisplayNameForm, SignOutButtons } from '@/components/account-controls';
import { AvatarPicker } from '@/components/avatar-picker';
import { SiteFooter, SiteHeader } from '@/components/site-chrome';
import { getDb } from '@/lib/db';
import { getProfile, getSession } from '@/lib/session';
import { acceptPolicyAction, confirmAgeAction, setAvatarAction } from './actions';

export const metadata: Metadata = {
  title: 'Your account · stock-ex',
  robots: { index: false },
};

const DATE = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long' });

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, params] = await Promise.all([getSession(), searchParams]);
  if (!session) {
    // An expired verification link lands here with ?error=...; carry it to the login page.
    const error = typeof params.error === 'string' ? params.error : undefined;
    redirect(error ? `/login?${new URLSearchParams({ error }).toString()}` : '/login');
  }
  const { user } = session;
  const [profile, needsPassword] = await Promise.all([
    getProfile(user.id),
    hasPassword(getDb(), user.id),
  ]);
  const ageConfirmedAt = profile?.ageConfirmedAt ?? null;
  const policyCurrent = profile?.policyVersion === POLICY_VERSION;
  const avatar = avatarOf(profile?.avatarIcon, profile?.avatarColor);

  return (
    <>
      <SiteHeader />
      <main id="main" className="page-enter mx-auto max-w-3xl px-4 py-10">
        <p className="label text-sm uppercase">Player profile</p>
        <h1 className="mt-1 text-4xl break-words uppercase">Hello, {user.name}</h1>
        <p className="mt-2 text-ink-300">Member since {DATE.format(user.createdAt)}.</p>

        {ageConfirmedAt ? null : (
          <section aria-labelledby="age-heading" className="panel panel-accent mt-6 p-5">
            <h2 id="age-heading" className="flex items-center gap-2 text-xl text-sand-300">
              <TriangleAlert className="h-5 w-5 text-accent-400" aria-hidden="true" />
              One more step: confirm your age
            </h2>
            <p className="mt-2 text-sm text-ink-300">
              stock-ex accounts are for adults only. We just need your word; we never ask for a
              birth date.
            </p>
            <form action={confirmAgeAction} className="mt-4 space-y-3">
              <label className="flex cursor-pointer items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  name="ageConfirmed"
                  value="yes"
                  required
                  className="mt-0.5 h-5 w-5 shrink-0 accent-bull-500"
                />
                <span>I confirm I am 18 or older.</span>
              </label>
              <button type="submit" className="btn-game btn-primary px-4 py-2">
                Confirm
              </button>
            </form>
          </section>
        )}

        {policyCurrent ? null : (
          <section aria-labelledby="policy-heading" className="panel panel-accent mt-6 p-5">
            <h2 id="policy-heading" className="flex items-center gap-2 text-xl text-sand-300">
              <TriangleAlert className="h-5 w-5 text-accent-400" aria-hidden="true" />
              {profile?.policyVersion ? 'Our policies changed' : 'Please accept our policies'}
            </h2>
            <p className="mt-2 text-sm text-ink-300">
              Read the{' '}
              <Link href="/privacy" className="underline hover:text-accent-400">
                Privacy Policy
              </Link>{' '}
              and{' '}
              <Link href="/terms" className="underline hover:text-accent-400">
                Terms of Use
              </Link>{' '}
              (updated {POLICY_VERSION}). You can still play as a guest without an account.
            </p>
            <form action={acceptPolicyAction} className="mt-4 space-y-3">
              <label className="flex cursor-pointer items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  name="policyAccepted"
                  value="yes"
                  required
                  className="mt-0.5 h-5 w-5 shrink-0 accent-bull-500"
                />
                <span>I accept the Privacy Policy and Terms of Use.</span>
              </label>
              <button type="submit" className="btn-game btn-primary px-4 py-2">
                Accept
              </button>
            </form>
          </section>
        )}

        <section aria-labelledby="details-heading" className="panel mt-6 p-5">
          <h2 id="details-heading" className="text-xl text-sand-300">
            Your details
          </h2>
          <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-ink-300">Email</dt>
            <dd className="flex flex-wrap items-center gap-2 break-all">
              {user.email}
              {user.emailVerified ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-bull-500 px-2 py-0.5 text-xs font-bold text-ink-950">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Confirmed
                </span>
              ) : null}
            </dd>
            <dt className="text-ink-300">Age confirmed</dt>
            <dd>{ageConfirmedAt ? DATE.format(ageConfirmedAt) : 'Not yet'}</dd>
            <dt className="text-ink-300">Policies accepted</dt>
            <dd>
              {profile?.policyAcceptedAt
                ? `${DATE.format(profile.policyAcceptedAt)} (version ${profile.policyVersion ?? '?'})`
                : 'Not yet'}
            </dd>
          </dl>
          <div className="mt-5 border-t border-ink-700 pt-5">
            <DisplayNameForm current={user.name} />
          </div>
        </section>

        <section aria-labelledby="avatar-heading" className="panel mt-6 p-5">
          <h2 id="avatar-heading" className="text-xl text-sand-300">
            Avatar
          </h2>
          <p className="mt-1 mb-4 text-sm text-ink-300">
            Shown next to your name on the leaderboards.
          </p>
          <AvatarPicker current={avatar} action={setAvatarAction} />
        </section>

        <section aria-labelledby="games-heading" className="panel mt-6 p-5">
          <h2 id="games-heading" className="text-xl text-sand-300">
            Your games
          </h2>
          <p className="mt-1 mb-4 text-sm text-ink-300">
            Every game you finish signed in is saved with its replay.
          </p>
          <Link href="/history" className="btn-game btn-ghost px-4 py-2">
            <History className="h-4 w-4" aria-hidden="true" />
            Match history and stats
          </Link>
        </section>

        <section aria-labelledby="session-heading" className="panel mt-6 p-5">
          <h2 id="session-heading" className="text-xl text-sand-300">
            Signing out
          </h2>
          <p className="mt-1 mb-4 text-sm text-ink-300">
            Used a shared computer? Signing out on every device ends all your sessions at once.
          </p>
          <SignOutButtons />
        </section>

        <section aria-labelledby="data-heading" className="panel mt-6 p-5">
          <h2 id="data-heading" className="text-xl text-sand-300">
            Your data
          </h2>
          <p className="mt-1 mb-4 text-sm text-ink-300">
            One file with everything we hold about you: account, profile, sessions, stats and games.
            See the{' '}
            <Link href="/privacy" className="underline hover:text-accent-400">
              Privacy Policy
            </Link>{' '}
            for how long we keep it.
          </p>
          <a href="/api/account/export" download className="btn-game btn-ghost px-4 py-2">
            <Download className="h-4 w-4" aria-hidden="true" />
            Download my data
          </a>
        </section>

        <section aria-labelledby="delete-heading" className="panel mt-6 p-5">
          <h2 id="delete-heading" className="text-xl text-sand-300">
            Delete your account
          </h2>
          <div className="mt-3">
            <DeleteAccountForm needsPassword={needsPassword} />
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
