import type { Metadata } from 'next';
import { GrievanceEmail, LegalHeading, LegalPage } from '@/components/legal-page';

export const metadata: Metadata = {
  title: 'Community guidelines · stock-ex',
  description: 'How to be a good trader at the stock-ex table.',
};

export default function CommunityGuidelinesPage() {
  return (
    <LegalPage title="Community guidelines">
      <p>stock-ex is meant to be fun for everyone at the table. Trade hard, play fair, be kind.</p>

      <LegalHeading>At the table and in chat</LegalHeading>
      <ul className="list-disc space-y-2 pl-6">
        <li>No harassment, hate, threats or sexual content.</li>
        <li>No spam, advertising or links to scams.</li>
        <li>Don’t share anyone’s personal information, including your own.</li>
        <li>Display names follow the same rules: nothing offensive and no impersonation.</li>
        <li>Banter about the game is fine; attacking a person is not.</li>
      </ul>

      <LegalHeading>Playing fair</LegalHeading>
      <ul className="list-disc space-y-2 pl-6">
        <li>Don’t team up with others to throw games or farm leaderboard wins.</li>
        <li>Don’t stall on purpose; the turn timer passes for you anyway.</li>
        <li>Don’t use other programs to play for you. Our bots are the only bots.</li>
      </ul>

      <LegalHeading>Reporting</LegalHeading>
      <p>
        Use the report button next to a chat message, or write to <GrievanceEmail /> with the room
        code and roughly when it happened. Reports are kept for 30 days.
      </p>

      <LegalHeading>What we do</LegalHeading>
      <p>
        Depending on how serious it is: remove messages, remove a player from a room, correct
        leaderboards, or suspend or delete an account.
      </p>
    </LegalPage>
  );
}
