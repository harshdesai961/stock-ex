import { POLICY_VERSION } from '@stock-ex/shared';
import type { ReactNode } from 'react';
import { serverEnv } from '@/lib/env';
import { SiteFooter, SiteHeader } from './site-chrome';

/** The four legal pages share one layout, the version date and the draft notice (spec 12.4). */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main id="main" className="page-enter mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-4xl uppercase">{title}</h1>
        <p className="mt-2 text-sm text-ink-300">Version {POLICY_VERSION}</p>
        <p className="panel panel-accent mt-4 p-4 text-sm">
          Draft written in plain language by the stock-ex developers. It needs a legal review before
          any commercial launch.
        </p>
        <div className="mt-8 space-y-4 leading-relaxed">{children}</div>
      </main>
      <SiteFooter />
    </>
  );
}

/** A section heading inside a legal page. */
export function LegalHeading({ children }: { children: ReactNode }) {
  return <h2 className="pt-4 text-2xl text-sand-300">{children}</h2>;
}

/** The grievance mailbox as a mailto link, or a note while it isn't set (development only). */
export function GrievanceEmail() {
  const email = serverEnv().GRIEVANCE_EMAIL;
  if (!email) return <span>(the grievance address is not set on this server yet)</span>;
  return (
    <a href={`mailto:${email}`} className="font-bold underline hover:text-accent-400">
      {email}
    </a>
  );
}
