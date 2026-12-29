import { INACTIVE_ACCOUNT_YEARS, INACTIVITY_NOTICE_DAYS } from '@stock-ex/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { GrievanceEmail, LegalHeading, LegalPage } from '@/components/legal-page';

export const metadata: Metadata = {
  title: 'Privacy Policy · stock-ex',
  description: 'What stock-ex stores about you, why, for how long, and your rights.',
};

// Itemised from docs/DATA_INVENTORY.md (spec 12.3: each field, its purpose and retention).
const ROWS: { data: string; why: string; kept: string }[] = [
  {
    data: 'Email address',
    why: 'Signing in, confirming your address, password resets, account notices',
    kept: 'Until you delete your account',
  },
  {
    data: 'Password (stored only as a scrypt hash), or your Google, Discord, Facebook or X account id',
    why: 'Signing in',
    kept: 'Until you delete your account',
  },
  {
    data: 'Display name and avatar choice',
    why: 'Shown at the table and on leaderboards',
    kept: 'Until you delete your account',
  },
  {
    data: 'When you confirmed you are 18 or older, and when you accepted these policies',
    why: 'Proof of the age rule and of your consent',
    kept: 'Until you delete your account',
  },
  {
    data: 'Sign-in sessions: IP address, browser name, expiry',
    why: 'Keeping you signed in, “sign out on every device”, stopping abuse',
    kept: 'Until you sign out, or a day after the session expires (7 days unless used)',
  },
  {
    data: 'How often an IP address or account signs in, asks for an email or downloads its data',
    why: 'Slowing down password guessing and spam',
    kept: 'About a day after it was last used',
  },
  {
    data: 'Games you finish while signed in: your seat, the moves, final cash and placement; your stats',
    why: 'Match history, replays, stats and leaderboards',
    kept: 'Until you delete your account; other players keep the game, with your seat shown as “Deleted player”',
  },
  {
    data: 'When you were last active',
    why: 'Deleting accounts nobody uses',
    kept: 'Until you delete your account',
  },
  {
    data: 'Table chat messages',
    why: 'Showing the conversation at the table',
    kept: 'A few hours, while the room is open',
  },
  {
    data: 'Chat messages someone reports, with who wrote and who reported them',
    why: 'Dealing with abuse',
    kept: '30 days',
  },
  {
    data: 'Security logs (IP address, account id, what happened; never passwords or emails)',
    why: 'Detecting and investigating abuse, as the law requires',
    kept: 'At least one year, then deleted',
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        stock-ex is a board game played with pretend money, and we collect as little as we can.
        Guests don’t sign up or give us contact details: a nickname lives only in the game room for
        a few hours, and a cookie keeps your seat for a day if you refresh. Like every website, we
        see a guest’s IP address, and chat and security logs work as described below. The rest of
        this page is about accounts, which are for people aged 18 or older.
      </p>

      <LegalHeading>What we store and why</LegalHeading>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-ink-300">
            <tr>
              <th scope="col" className="py-2 pr-3">
                What
              </th>
              <th scope="col" className="py-2 pr-3">
                Why
              </th>
              <th scope="col" className="py-2">
                How long
              </th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.data} className="border-t border-ink-700 align-top">
                <td className="py-2 pr-3">{r.data}</td>
                <td className="py-2 pr-3">{r.why}</td>
                <td className="py-2">{r.kept}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        We never ask for your phone number, birth date, location or contacts. Guests’ nicknames are
        never saved with finished games: a guest appears as “Guest 3”.
      </p>

      <LegalHeading>Cookies</LegalHeading>
      <p>
        Only the cookies the site needs to work: your sign-in session, and for guests the seat
        cookie. No advertising or tracking cookies, so there is no cookie banner. Your table theme,
        sound setting, last nickname and practice score stay in your own browser.
      </p>

      <LegalHeading>Who else handles it</LegalHeading>
      <p>
        Our hosting and database providers store it, and our email provider delivers our emails.
        When you sign up or reset a password, Cloudflare Turnstile checks that you are not a robot,
        using your IP address and details of your browser. If you sign in with Google, Discord,
        Facebook or X, that company knows you used stock-ex. When the optional AI features are on,
        the AI provider sees game moves with seat labels instead of names, and rules questions,
        which we do not store. We never sell your data and show no behavioural ads.
      </p>

      <LegalHeading>Your rights</LegalHeading>
      <ul className="list-disc space-y-2 pl-6">
        <li>
          <strong>See your data:</strong> on{' '}
          <Link href="/account" className="underline">
            your account page
          </Link>
          , Download my data gives you one file with your account, sign-in methods, profile,
          sessions, stats and games. For anything else above, write to the grievance address below.
        </li>
        <li>
          <strong>Correct it:</strong> change your display name or avatar on your account page.
        </li>
        <li>
          <strong>Delete it and withdraw your consent:</strong> Delete my account, on your account
          page. Once you confirm by email, your account, profile and stats are gone at once. Chat,
          reports and security logs go when their time above runs out.
        </li>
        <li>
          <strong>Nominate someone</strong> to use these rights for you if you die or cannot: write
          to the grievance address below.
        </li>
      </ul>

      <LegalHeading>Unused accounts</LegalHeading>
      <p>
        We delete accounts nobody has signed in to or played with for {INACTIVE_ACCOUNT_YEARS}{' '}
        years. We email you at least {INACTIVITY_NOTICE_DAYS} days before; sign in and the account
        stays.
      </p>

      <LegalHeading>If something goes wrong</LegalHeading>
      <p>
        If your data is ever exposed, we tell the Data Protection Board of India and email the
        people affected, without delay.
      </p>

      <LegalHeading>Questions and complaints</LegalHeading>
      <p>
        Write to <GrievanceEmail />. We reply within 7 days and aim to resolve complaints within 30.
        If you are not satisfied, you can complain to the Data Protection Board of India. See{' '}
        <Link href="/grievance" className="underline">
          Grievances and contact
        </Link>
        .
      </p>

      <LegalHeading>Changes</LegalHeading>
      <p>
        When this policy changes in a way that matters, the version date above changes and we ask
        you to accept it again on your account page.
      </p>
    </LegalPage>
  );
}
