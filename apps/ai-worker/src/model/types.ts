import type { z } from 'zod';

// The only way the worker talks to a model (docs/AI_PLAN.md A4). Every reply is checked
// against a Zod schema before anything uses it; a reply that fails is an error, never data.

export type Purpose = 'bot' | 'headlines' | 'rules' | 'coach';

export interface ChatRequest<T> {
  readonly purpose: Purpose;
  /** Fixed instructions written by us. */
  readonly system: string;
  /** The task, with any outside text inside clearly marked data blocks. */
  readonly user: string;
  readonly schema: z.ZodType<T>;
  /** A short name for the JSON schema sent to the provider. */
  readonly schemaName: string;
  readonly maxTokens: number;
  readonly timeoutMs: number;
  /** Counted against the per-game budget when set (A12). */
  readonly gameCode?: string;
}

export type ChatFailure = 'disabled' | 'budget' | 'timeout' | 'http' | 'invalid';

export type ChatResult<T> =
  | { readonly ok: true; readonly data: T; readonly tokens: number }
  /** `detail` is safe to log: a status code or a schema path, never the model's text. */
  | { readonly ok: false; readonly reason: ChatFailure; readonly detail: string };

export interface ChatModel {
  /** The model's name, for logs and evaluation reports. */
  readonly name: string;
  chat<T>(request: ChatRequest<T>): Promise<ChatResult<T>>;
}

export interface Embedder {
  /** Stored with each chunk: vectors from different models are never compared. */
  readonly model: string;
  /** One vector of EMBEDDING_DIMENSIONS numbers per text, in order. */
  embed(texts: readonly string[]): Promise<number[][]>;
}

/** A model that is switched off: every call fails at once, so callers use their fallback. */
export const NO_MODEL: ChatModel = {
  name: 'none',
  chat: () => Promise.resolve({ ok: false, reason: 'disabled', detail: 'no model configured' }),
};

/** Parses a reply that should be JSON, tolerating a Markdown code fence around it. */
export function parseJsonReply<T>(text: string, schema: z.ZodType<T>): ChatResult<T> {
  const body = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, reason: 'invalid', detail: 'reply is not JSON' };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.join('.') ?? '';
    return { ok: false, reason: 'invalid', detail: `reply does not match the schema at "${path}"` };
  }
  return { ok: true, data: parsed.data, tokens: 0 };
}
