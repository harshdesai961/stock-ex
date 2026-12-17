import { COMPANIES, type CompanyId, type PlayerView, type PriceChange } from '@stock-ex/engine';
import { z } from 'zod';
import { companyIdSchema, decisionActionSchema, tradingActionSchema } from './game.js';
import { roomCodeSchema } from './room.js';

// Contracts between the game server and the AI worker (docs/AI_PLAN.md A8): one BullMQ queue,
// `ai`, with payloads and results Zod-checked on both sides like any other external input.

export const AI_QUEUE = 'ai';
/** The same Redis key prefix as the `game` queue. */
export const AI_QUEUE_PREFIX = 'stockex:bull';

/** How long the server waits for each kind of answer before using its fallback (A8). */
export const AI_DEADLINES_MS = { bot: 8_000, headlines: 5_000, rules: 10_000 } as const;

// --- Bot views without names or ids (spec 9.2, A9) --------------------------------------------

/** The names a model may see: the viewer is "You", everyone else "Player N" by seat. */
export const SEAT_LABEL = /^(You|Player [1-6])$/;
/** Player ids a model may see: `p0` to `p5`, the seat number. */
export const SEAT_ID = /^p[0-5]$/;
const MEMBER_ID = /m_[A-Za-z0-9_-]{12}/g;

/**
 * A bot's view with every player name swapped for a seat label and every player id (they
 * appear in phases, roles and the waiting list too) for `p<seat>`. Nothing in it identifies a
 * person, so it can go to a model provider.
 */
export function redactView(view: PlayerView): PlayerView {
  const idBySeat = new Map(view.players.map((p) => [p.id, `p${String(p.seat)}`]));
  const json = JSON.stringify({
    ...view,
    players: view.players.map((p) => ({
      ...p,
      name: p.id === view.viewerId ? 'You' : `Player ${String(p.seat + 1)}`,
    })),
  }).replace(MEMBER_ID, (id) => idBySeat.get(id) ?? 'p?');
  return JSON.parse(json) as PlayerView;
}

const seatViewSchema = z.looseObject({
  id: z.string().regex(SEAT_ID),
  seat: z.number().int().min(0).max(5),
  name: z.string().regex(SEAT_LABEL),
  isBot: z.boolean(),
  cash: z.number().int(),
  holdings: z.record(companyIdSchema, z.number().int().min(0)),
  netWorth: z.number(),
  handSize: z.number().int().min(0),
  hand: z.array(z.looseObject({ id: z.string().max(40) })).nullable(),
});

/**
 * The shape the worker checks before a view reaches a prompt. The view comes from our own
 * server's `projectForPlayer`, so only the parts the bot reads and the privacy rules are
 * checked in depth; a name or id that is not a label fails here.
 */
export const botViewSchema = z.looseObject({
  viewerId: z.string().regex(SEAT_ID),
  version: z.number().int().min(0),
  period: z.number().int().min(1),
  settings: z.looseObject({ periods: z.number().int().min(1) }),
  phase: z.looseObject({ kind: z.string().max(40) }),
  companies: z.record(companyIdSchema, z.looseObject({ price: z.number().int().min(0) })),
  players: z.array(seatViewSchema).min(2).max(6),
  legal: z.looseObject({ kind: z.string().max(40) }),
  seed: z.null(),
});

/** The worker's personas (spec 9.2); the server picks one per bot from its member id. */
export const PERSONAS = ['cautious', 'aggressive', 'contrarian'] as const;
export type Persona = (typeof PERSONAS)[number];

export const botThoughtSchema = z.string().trim().min(1).max(140);

export const aiBotResultSchema = z
  .object({
    action: z.union([tradingActionSchema, decisionActionSchema]),
    /** A one-line reason shown in the Market Tape; null with the fallback. */
    thought: botThoughtSchema.nullable(),
    source: z.enum(['model', 'fallback']),
    modelCalls: z.number().int().min(0),
    /** Proposals the worker's own check refused (each one was retried or fell back). */
    illegal: z.number().int().min(0),
  })
  .strict();
export type AiBotResult = z.infer<typeof aiBotResultSchema>;

// --- Headlines (spec 9.2, A7 in docs/AI_PLAN.md section 4) ------------------------------------

export const moverSchema = z
  .object({
    companyId: companyIdSchema,
    from: z.number().int().min(0),
    to: z.number().int().min(0),
  })
  .strict();
export type Mover = z.infer<typeof moverSchema>;

export const headlineSchema = z
  .object({ companyId: companyIdSchema, text: z.string().trim().min(1).max(100) })
  .strict();
export type Headline = z.infer<typeof headlineSchema>;

export const aiHeadlinesResultSchema = z
  .object({ items: z.array(headlineSchema).max(6), source: z.enum(['model', 'template']) })
  .strict();
export type AiHeadlinesResult = z.infer<typeof aiHeadlinesResultSchema>;

const percent = (m: Mover) =>
  m.from === 0 ? (m.to > 0 ? 100 : 0) : ((m.to - m.from) / m.from) * 100;

/** Moves of 20% or more, biggest first, at most three; else the single biggest move. */
export function bigMovers(changes: readonly PriceChange[]): Mover[] {
  const movers = changes
    .filter((c) => c.to !== c.from)
    .map((c) => ({ companyId: c.companyId, from: c.from, to: c.to }))
    .sort(
      (a, b) =>
        Math.abs(percent(b)) - Math.abs(percent(a)) || a.companyId.localeCompare(b.companyId),
    );
  const big = movers.filter((m) => Math.abs(percent(m)) >= 20).slice(0, 3);
  return big.length > 0 ? big : movers.slice(0, 1);
}

const NAMES = new Map<CompanyId, string>(COMPANIES.map((c) => [c.id, c.name]));
export const companyName = (id: CompanyId): string => NAMES.get(id) ?? id;

const RISE = [
  '{name} soars as traders pile in',
  'Buyers queue up for {name}',
  '{name} rallies: "nobody saw it coming"',
];
const FALL = [
  '{name} slides as sellers rush out',
  'Gloom at {name}: shares tumble',
  '{name} stumbles on Dalal Street whispers',
];
const CRASH = ['{name} collapses: trading suspended at zero'];

/** Fictional headlines without a model (spec 9.2 fallback); the same movers give the same text. */
export function templateHeadlines(movers: readonly Mover[], period: number): Headline[] {
  return movers.map((m, i) => {
    const pool = m.to === 0 ? CRASH : m.to > m.from ? RISE : FALL;
    const line = pool[(period + i + Number(m.companyId.slice(1))) % pool.length] ?? '{name} moves';
    const pct = Math.round(Math.abs(percent(m)));
    const text = `${line.replace('{name}', companyName(m.companyId))} (${m.to > m.from ? '+' : '−'}${String(pct)}%)`;
    return { companyId: m.companyId, text: text.slice(0, 100) };
  });
}

// --- Rules assistant (spec 9.3, A11) -----------------------------------------------------------

export const RULES_QUESTION_MAX = 300;
export const rulesQuestionSchema = z
  .object({ question: z.string().trim().min(3).max(RULES_QUESTION_MAX) })
  .strict();

export const ruleCitationSchema = z
  .object({
    id: z.string().regex(/^(rules|htp):[A-Za-z0-9.-]{1,24}$/),
    title: z.string().max(120),
    /** A short extract, so a citation can be read without leaving the answer. */
    snippet: z.string().max(400),
  })
  .strict();
export type RuleCitation = z.infer<typeof ruleCitationSchema>;

export const rulesAnswerSchema = z
  .object({
    /** `answer`: the model answered from the cited sections. `search`: matching sections only. */
    mode: z.enum(['answer', 'search']),
    answer: z.string().max(1200).nullable(),
    /** False when the rules don't cover the question; the answer then says so. */
    covered: z.boolean(),
    citations: z.array(ruleCitationSchema).max(5),
  })
  .strict();
export type RulesAnswer = z.infer<typeof rulesAnswerSchema>;

/** A retrieved section of the rules: what both the worker and the server's fallback search return. */
export interface RuleSection {
  readonly id: string;
  readonly title: string;
  readonly content: string;
}

/** Markdown out of a snippet: no emphasis marks or backticks, list dashes as bullets. */
const plainText = (content: string): string =>
  content
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(^| )- /g, '$1• ')
    .trim();

const snippetOf = (content: string, max = 300): string =>
  content.length <= max ? content : `${content.slice(0, max - 1).trimEnd()}…`;

export const citationOf = (section: RuleSection): RuleCitation => ({
  id: section.id,
  title: section.title.slice(0, 120),
  snippet: snippetOf(plainText(section.content)),
});

/** The fallback answer: the best sections, no model (AI off, over budget, slow or refused). */
export const searchAnswer = (sections: readonly RuleSection[]): RulesAnswer => ({
  mode: 'search',
  answer: null,
  covered: sections.length > 0,
  citations: sections.slice(0, 5).map(citationOf),
});

/** `GET /api/features`: what the web app may offer. */
export const featuresSchema = z.object({ ai: z.boolean() }).strict();
export type Features = z.infer<typeof featuresSchema>;

// --- Messages to the table (A10) ---------------------------------------------------------------

/** `game:botThought`: one line from an AI bot about the move it just made, already filtered. */
export interface BotThoughtMessage {
  readonly playerId: string;
  /** The game version the move produced, so a late thought can be placed on the tape. */
  readonly version: number;
  readonly thought: string;
}

/** `game:headlines`: templates straight after the reveal, then model text if it arrives. */
export interface HeadlinesMessage {
  readonly period: number;
  readonly items: readonly Headline[];
  readonly source: 'model' | 'template';
}

// --- The jobs ----------------------------------------------------------------------------------

export const aiJobSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('bot'),
      code: roomCodeSchema,
      version: z.number().int().min(0),
      persona: z.enum(PERSONAS),
      view: botViewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('headlines'),
      code: roomCodeSchema,
      period: z.number().int().min(1),
      movers: z.array(moverSchema).min(1).max(6),
    })
    .strict(),
  z.object({ kind: z.literal('rules'), question: rulesQuestionSchema.shape.question }).strict(),
]);
export type AiJob = z.infer<typeof aiJobSchema>;
