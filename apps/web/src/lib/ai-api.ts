'use client';

import {
  featuresSchema,
  rulesAnswerSchema,
  type Features,
  type RulesAnswer,
} from '@stock-ex/shared';
import { useEffect, useState } from 'react';

// The game server's two AI endpoints (docs/AI_PLAN.md A11). Both are plain fetches to the
// server's own origin, which the CSP's connect-src already allows; no cookies are sent.

const SERVER_URL = process.env.NEXT_PUBLIC_SERVER_URL ?? 'http://localhost:4000';
const OFF: Features = { ai: false };

let features: Promise<Features> | null = null;

/** Asked once per tab. Anything unexpected means AI is off, so nothing is offered. */
export function loadFeatures(): Promise<Features> {
  features ??= fetch(`${SERVER_URL}/api/features`, { signal: AbortSignal.timeout(5000) })
    .then(async (res) => (res.ok ? featuresSchema.catch(OFF).parse(await res.json()) : OFF))
    .catch(() => OFF);
  return features;
}

/** Whether to offer AI players and the rules assistant; false until the server says. */
export function useAiEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    void loadFeatures().then((f) => {
      if (live) setEnabled(f.ai);
    });
    return () => {
      live = false;
    };
  }, []);
  return enabled;
}

export type AskResult = { ok: true; answer: RulesAnswer } | { ok: false; message: string };

/** The message in the server's error body (AllExceptionsFilter), which is safe to show. */
function errorMessage(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('message' in body)) return null;
  return typeof body.message === 'string' ? body.message.slice(0, 200) : null;
}

/** One question to the rules assistant. The reply is checked like any other external input. */
export async function askRules(question: string): Promise<AskResult> {
  try {
    const res = await fetch(`${SERVER_URL}/api/rules/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question }),
      signal: AbortSignal.timeout(15_000),
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        message: errorMessage(body) ?? 'The rules assistant is not answering right now.',
      };
    }
    const answer = rulesAnswerSchema.safeParse(body);
    return answer.success
      ? { ok: true, answer: answer.data }
      : { ok: false, message: 'The rules assistant sent something unexpected.' };
  } catch {
    return { ok: false, message: 'Could not reach the rules assistant. Try again.' };
  }
}
