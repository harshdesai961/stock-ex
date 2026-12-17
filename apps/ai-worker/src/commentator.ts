import {
  companyName,
  headlineSchema,
  templateHeadlines,
  type AiHeadlinesResult,
  type Mover,
} from '@stock-ex/shared';
import { z } from 'zod';
import type { ChatModel } from './model/types.js';

// The market commentator (spec 9.2): one fictional headline per big mover after each reveal.
// The model gets only company names and prices; with any failure the template text is used.

export const HEADLINES_TIMEOUT_MS = 4_000;

const SYSTEM = `You write one-line fictional financial headlines for a board game set on an imaginary stock exchange.
The companies are fictional. Never mention real people, real companies or real events.
Keep each headline under 90 characters, playful but not offensive, with no Markdown.
Reply with JSON: {"items": [{"companyId": "...", "text": "..."}]}, one item per company given, same ids.`;

const replySchema = z.object({ items: z.array(headlineSchema).min(1).max(6) }).strict();

export async function writeHeadlines(
  period: number,
  movers: readonly Mover[],
  model: ChatModel,
): Promise<AiHeadlinesResult> {
  const fallback: AiHeadlinesResult = {
    items: templateHeadlines(movers, period),
    source: 'template',
  };
  const facts = movers
    .map(
      (m) => `- ${m.companyId} "${companyName(m.companyId)}": ${String(m.from)} → ${String(m.to)}`,
    )
    .join('\n');
  const reply = await model.chat({
    purpose: 'headlines',
    system: SYSTEM,
    user: `End of Bargain Period ${String(period)}. Price changes:\n${facts}`,
    schema: replySchema,
    schemaName: 'headlines',
    maxTokens: 300,
    timeoutMs: HEADLINES_TIMEOUT_MS,
  });
  if (!reply.ok) return fallback;
  const wanted = new Set(movers.map((m) => m.companyId));
  const items = reply.data.items.filter((h) => wanted.delete(h.companyId));
  // Every mover gets exactly one headline, or the whole set comes from the template.
  return wanted.size === 0 ? { items, source: 'model' } : fallback;
}
