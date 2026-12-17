import { createHash } from 'node:crypto';
import { EMBEDDING_DIMENSIONS } from '@stock-ex/db';
import type { ChatModel, ChatRequest, ChatResult, Embedder } from './types.js';

// Stand-ins that need no account or network (docs/AI_PLAN.md A2): the tests, CI and a local
// worker without a key use them, so every graph runs end to end offline.

const STOP = new Set(
  'a an and are as at be by can do does for from has have how i if in is it its my of on or so that the their them then there these this to was what when where which who why will with you your'.split(
    ' ',
  ),
);

/** Lower-case words without stop words, with plural and -ing/-ed endings trimmed. */
export function terms(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((w) => !STOP.has(w))
    .map((w) => w.replace(/(ies)$/, 'y').replace(/(ing|ed|es|s)$/, '') || w);
}

function bucket(feature: string): { index: number; sign: number } {
  const digest = createHash('sha256').update(feature).digest();
  return {
    index: digest.readUInt32BE(0) % EMBEDDING_DIMENSIONS,
    sign: (digest[4] ?? 0) & 1 ? 1 : -1,
  };
}

/**
 * Feature hashing of words and word pairs into a unit vector. Not a language model, but texts
 * that share words land near each other, so vector search works without a provider.
 */
export const localEmbedder: Embedder = {
  model: 'local-hash-1024',
  embed: (texts) =>
    Promise.resolve(
      texts.map((text) => {
        const words = terms(text);
        const features = [...words];
        let previous: string | undefined;
        for (const word of words) {
          if (previous !== undefined) features.push(`${previous} ${word}`);
          previous = word;
        }
        const sums = new Map<number, number>();
        for (const feature of features) {
          const { index, sign } = bucket(feature);
          sums.set(index, (sums.get(index) ?? 0) + sign);
        }
        const vector = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => sums.get(i) ?? 0);
        const norm = Math.hypot(...vector) || 1;
        return vector.map((v) => v / norm);
      }),
    ),
};

const firstMatch = (text: string, pattern: RegExp): string | undefined => pattern.exec(text)?.[1];

/**
 * A deterministic stand-in for a real model, for dry runs (`--fake`) and tests: the bot takes the
 * best-looking candidate it was shown, the rules assistant answers from the first passage, the
 * commentator and coach restate their facts. It shows every pipeline working, not model quality.
 */
export function scriptedReply(request: ChatRequest<unknown>): unknown {
  const text = request.user;
  switch (request.purpose) {
    case 'bot': {
      const candidate = firstMatch(text, /^- (\{.*\}): [+-]?[\d,]+$/m);
      return {
        action: candidate ? (JSON.parse(candidate) as unknown) : { type: 'PASS' },
        thought: 'Following the card count.',
      };
    }
    case 'headlines':
      return {
        items: [...text.matchAll(/^- (C\d) "([^"]+)": (\d+) → (\d+)$/gm)].map((m) => ({
          companyId: m[1],
          text: `${m[2] ?? ''} ${Number(m[4]) >= Number(m[3]) ? 'climbs' : 'slips'} on the trading floor`,
        })),
      };
    case 'rules': {
      const id = firstMatch(text, /<passage id="([^"]+)"/);
      const body = firstMatch(text, /<passage [^>]*>\n([^\n]+)/) ?? '';
      return id
        ? { answer: body.slice(0, 300) || 'See the cited section.', citations: [id], covered: true }
        : { answer: 'The rules shown do not cover that.', citations: [], covered: false };
    }
    case 'coach':
      return {
        moments: [...text.matchAll(/<moment n="\d+" period="(\d+)">([^<]+)<\/moment>/g)].map(
          (m) => ({
            period: Number(m[1]),
            title: 'A moment from your game',
            text: m[2] ?? '',
            tip: 'Check your own cards before you trade.',
            citation: null,
          }),
        ),
      };
  }
}

/**
 * A chat model that answers with whatever `respond` returns, checked against the request's
 * schema like a real reply. Records every request so tests can inspect the prompts.
 */
export class FakeChat implements ChatModel {
  readonly name = 'fake';
  readonly requests: ChatRequest<unknown>[] = [];

  constructor(private readonly respond: (request: ChatRequest<unknown>, call: number) => unknown) {}

  chat<T>(request: ChatRequest<T>): Promise<ChatResult<T>> {
    this.requests.push(request);
    const reply = this.respond(request, this.requests.length);
    if (reply instanceof Error) {
      return Promise.resolve({ ok: false, reason: 'timeout', detail: reply.message });
    }
    const parsed = request.schema.safeParse(reply);
    return Promise.resolve(
      parsed.success
        ? { ok: true, data: parsed.data, tokens: 100 }
        : { ok: false, reason: 'invalid', detail: 'reply does not match the schema' },
    );
  }
}
