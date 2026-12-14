import type { Metadata } from 'next';
import { ModeSelect } from '@/components/mode-select';
import { SiteFooter, SiteHeader } from '@/components/site-chrome';
import { signedInName } from '@/lib/session';

// /play: the mode select, where the landing page's Play button leads (docs/WEB_APP_PLAN.md 4.1).

export const metadata: Metadata = {
  title: 'Play · stock-ex',
};

export default async function PlayPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="page-enter mx-auto max-w-6xl px-4 py-8">
        <ModeSelect signedInAs={await signedInName()} />
      </main>
      <SiteFooter />
    </>
  );
}
