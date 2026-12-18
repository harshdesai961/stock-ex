import type { Metadata } from 'next';
import Link from 'next/link';
import { SiteFooter, SiteHeader } from '@/components/site-chrome';

export const metadata: Metadata = {
  title: 'Account deleted · stock-ex',
  robots: { index: false },
};

/** Where "Delete my account" lands once the confirmation link has been used (P11). */
export default function GoodbyePage() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="page-enter mx-auto max-w-2xl px-4 py-16 text-center">
        <h1 className="text-4xl uppercase">Your account is deleted</h1>
        <p className="mt-4 text-ink-300">
          Your email, sign-in details, profile and stats are gone, and you are signed out on every
          device. Games you played stay in other players’ history without your name. You can still
          play as a guest any time.
        </p>
        <Link href="/" className="btn-game btn-primary mt-8 px-5 py-2">
          Back to the start
        </Link>
      </main>
      <SiteFooter />
    </>
  );
}
