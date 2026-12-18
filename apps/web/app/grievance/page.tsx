import type { Metadata } from 'next';
import Link from 'next/link';
import { GrievanceEmail, LegalHeading, LegalPage } from '@/components/legal-page';

export const metadata: Metadata = {
  title: 'Grievances and contact · stock-ex',
  description: 'How to reach the people who run stock-ex about privacy, abuse or anything else.',
};

/** The published grievance contact (spec 12.3, docs/PERSISTENCE_PLAN.md P4). */
export default function GrievancePage() {
  return (
    <LegalPage title="Grievances and contact">
      <p>
        For privacy requests, complaints about other players, security problems or anything else
        about stock-ex, email our grievance contact:
      </p>
      <p className="text-xl">
        <GrievanceEmail />
      </p>

      <LegalHeading>What to include</LegalHeading>
      <ul className="list-disc space-y-2 pl-6">
        <li>What happened, and when (roughly is fine).</li>
        <li>The room code, if it was in a game.</li>
        <li>
          Your account’s email address, if it is about your account. Never send your password: we
          will never ask for it.
        </li>
      </ul>

      <LegalHeading>What happens next</LegalHeading>
      <p>
        We reply within 7 days and aim to resolve complaints within 30. Many requests are quicker to
        do yourself:{' '}
        <Link href="/account" className="underline">
          your account page
        </Link>{' '}
        lets you download your data, change your name and avatar, and delete your account.
      </p>
      <p>
        If you are not satisfied with our answer, you can complain to the Data Protection Board of
        India.
      </p>
    </LegalPage>
  );
}
