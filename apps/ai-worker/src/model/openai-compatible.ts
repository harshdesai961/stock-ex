import { EMBEDDING_DIMENSIONS } from '@stock-ex/db';
import { z } from 'zod';
import {
  parseJsonReply,
  type ChatModel,
  type ChatRequest,
  type ChatResult,
  type Embedder,
} from './types.js';

// A small client for any OpenAI-compatible chat-completions and embeddings API (A4). The base
// URL and key come only from the worker's validated environment, never from a user. Replies are
// size-limited and Zod-checked; errors carry a status code, never the provider's body or the key.

type Fetch = typeof globalThis.fetch;

const MAX_REPLY_BYTES = 1_000_000;

const chatReplySchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
  usage: z.object({ total_tokens: z.number().int().min(0) }).optional(),
});

const embeddingReplySchema = z.object({
  data: z.array(z.object({ index: z.number().int().min(0), embedding: z.array(z.number()) })),
});

const join = (base: string, path: string) => `${base.replace(/\/+$/, '')}/${path}`;

async function postJson(
  fetchImpl: Fetch,
  url: string,
  apiKey: string,
  body: unknown,
  timeoutMs: number,
): Promise<
  { ok: true; json: unknown } | { ok: false; reason: 'timeout' | 'http'; detail: string }
> {
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    });
    if (!response.ok)
      return { ok: false, reason: 'http', detail: `HTTP ${String(response.status)}` };
    const text = await response.text();
    if (text.length > MAX_REPLY_BYTES)
      return { ok: false, reason: 'http', detail: 'reply too large' };
    return { ok: true, json: JSON.parse(text) as unknown };
  } catch (error) {
    const timedOut =
      error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return timedOut
      ? { ok: false, reason: 'timeout', detail: `no reply in ${String(timeoutMs)} ms` }
      : { ok: false, reason: 'http', detail: 'request failed' };
  }
}

export class OpenAiCompatibleChat implements ChatModel {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    readonly name: string,
    private readonly fetchImpl: Fetch = globalThis.fetch,
  ) {}

  async chat<T>(request: ChatRequest<T>): Promise<ChatResult<T>> {
    const reply = await postJson(
      this.fetchImpl,
      join(this.baseUrl, 'chat/completions'),
      this.apiKey,
      {
        model: this.name,
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.user },
        ],
        // Structured output where the provider supports it; the reply is checked either way.
        response_format: {
          type: 'json_schema',
          json_schema: { name: request.schemaName, schema: z.toJSONSchema(request.schema) },
        },
        max_tokens: request.maxTokens,
        temperature: 0.4,
      },
      request.timeoutMs,
    );
    if (!reply.ok) return reply;
    const parsed = chatReplySchema.safeParse(reply.json);
    if (!parsed.success) return { ok: false, reason: 'invalid', detail: 'unexpected reply shape' };
    const content = parsed.data.choices[0]?.message.content ?? '';
    const result = parseJsonReply(content, request.schema);
    return result.ok ? { ...result, tokens: parsed.data.usage?.total_tokens ?? 0 } : result;
  }
}

export class OpenAiCompatibleEmbedder implements Embedder {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    readonly model: string,
    private readonly fetchImpl: Fetch = globalThis.fetch,
    private readonly timeoutMs = 20_000,
  ) {}

  async embed(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const reply = await postJson(
      this.fetchImpl,
      join(this.baseUrl, 'embeddings'),
      this.apiKey,
      { model: this.model, input: texts, dimensions: EMBEDDING_DIMENSIONS },
      this.timeoutMs,
    );
    if (!reply.ok) throw new Error(`embedding request failed: ${reply.detail}`);
    const parsed = embeddingReplySchema.safeParse(reply.json);
    if (!parsed.success) throw new Error('embedding reply has an unexpected shape');
    const vectors = [...parsed.data.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    if (vectors.length !== texts.length) throw new Error('embedding reply has the wrong count');
    for (const v of vectors) {
      if (v.length !== EMBEDDING_DIMENSIONS) {
        throw new Error(
          `embedding has ${String(v.length)} numbers; choose a model that returns ${String(EMBEDDING_DIMENSIONS)}`,
        );
      }
    }
    return vectors;
  }
}
