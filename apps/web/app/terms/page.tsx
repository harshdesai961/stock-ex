import type { Metadata } from 'next';
import Link from 'next/link';
import { GrievanceEmail, LegalHeading, LegalPage } from '@/components/legal-page';

export const metadata: Metadata = {
  title: 'Terms of Use · stock-ex',
  description: 'The rules for using stock-ex.',
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Use">
      <p>
        By playing stock-ex or creating an account you agree to these terms. If you don’t agree,
        please don’t use the site.
      </p>

      <LegalHeading>It’s a game</LegalHeading>
      <ul className="list-disc space-y-2 pl-6">
        <li>The companies are fictional, and prices move only by the cards in the game.</li>
        <li>
          In-game rupees are play money. They can’t be bought, sold, won as prizes or cashed out.
          There are no real-money stakes of any kind.
        </li>
        <li>Nothing on stock-ex is investment advice.</li>
      </ul>

      <LegalHeading>Accounts</LegalHeading>
      <ul className="list-disc space-y-2 pl-6">
        <li>Accounts are only for people aged 18 or older. Anyone can play as a guest.</li>
        <li>Keep your sign-in details to yourself; you are responsible for your account.</li>
        <li>One person, one account. Don’t pretend to be someone else.</li>
        <li>
          You can delete your account at any time from your account page. We may suspend or delete
          accounts that break these terms or the{' '}
          <Link href="/community-guidelines" className="underline">
            community guidelines
          </Link>
          .
        </li>
      </ul>

      <LegalHeading>Fair play</LegalHeading>
      <ul className="list-disc space-y-2 pl-6">
        <li>Don’t cheat, exploit bugs, automate play outside our bots, or attack the service.</li>
        <li>
          Don’t try to see other players’ hidden cards or anyone else’s data. If you find a security
          problem, tell us privately at <GrievanceEmail />.
        </li>
        <li>Leaderboards may be corrected or reset if games were not played fairly.</li>
      </ul>

      <LegalHeading>The service</LegalHeading>
      <p>
        We run stock-ex as well as we can, but it is offered as it is, with no promise that it will
        always be available or free of bugs. A game may be lost if a server fails. As far as the law
        allows, we are not liable for losses from using it.
      </p>

      <LegalHeading>Chat</LegalHeading>
      <p>
        What you write in chat is shown to the people at your table. We may remove messages that
        break the community guidelines.
      </p>

      <LegalHeading>Our content</LegalHeading>
      <p>
        The game design, artwork and rules text are original to stock-ex; third-party assets are
        credited in the footer. Please don’t copy them.
      </p>

      <LegalHeading>Changes and law</LegalHeading>
      <p>
        We may change these terms; when we do, the version date above changes and account holders
        are asked to accept them again. These terms are governed by the laws of India. Questions and
        complaints: <GrievanceEmail />.
      </p>
    </LegalPage>
  );
}
