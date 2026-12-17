import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GuardedChat, MemoryCounter } from './guards.js';
import { FakeChat, localEmbedder } from './local.js';
import { OpenAiCompatibleChat, OpenAiCompatibleEmbedder } from './openai-compatible.js';
import { NO_MODEL, parseJsonReply, type ChatRequest } from './types.js';

const schema = z.object({ ok: z.boolean() }).strict();
const request: ChatRequest<{ ok: boolean }> = {
  purpose: 'rules',
  system: 'sys',
  user: 'user',
  schema,
  schemaName: 'test',
  maxTokens: 10,
  timeoutMs: 1_000,
};

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('the OpenAI-compatible client', () => {
  it('sends the schema and parses a fenced JSON reply', async () => {
    let sent: { url: string; body: Record<string, unknown>; auth: string | null } | undefined;
    const chat = new OpenAiCompatibleChat(
      'https://models.test/v1/',
      'secret-key',
      'model-x',
      (url, init) => {
        sent = {
          url: url as string,
          body: JSON.parse(init?.body as string) as Record<string, unknown>,
          auth: new Headers(init?.headers).get('authorization'),
        };
        return reply(200, {
          choices: [{ message: { content: '```json\n{"ok":true}\n```' } }],
          usage: { total_tokens: 42 },
        });
      },
    );
    await expect(chat.chat(request)).resolves.toEqual({ ok: true, data: { ok: true }, tokens: 42 });
    expect(sent?.url).toBe('https://models.test/v1/chat/completions');
    expect(sent?.auth).toBe('Bearer secret-key');
    expect(sent?.body).toMatchObject({
      model: 'model-x',
      max_tokens: 10,
      response_format: { type: 'json_schema' },
    });
  });

  it('turns HTTP errors, bad shapes and schema misses into failures that never echo the key', async () => {
    const failing = (body: unknown, status = 200) =>
      new OpenAiCompatibleChat('https://models.test/v1', 'secret-key', 'm', () =>
        reply(status, body),
      ).chat(request);
    const http = await failing({ error: 'secret-key is invalid' }, 401);
    expect(http).toEqual({ ok: false, reason: 'http', detail: 'HTTP 401' });
    await expect(failing({ nope: true })).resolves.toMatchObject({ ok: false, reason: 'invalid' });
    await expect(
      failing({ choices: [{ message: { content: '{"ok":"yes"}' } }] }),
    ).resolves.toMatchObject({
      ok: false,
      reason: 'invalid',
    });
  });

  it('reports a timeout', async () => {
    const chat = new OpenAiCompatibleChat('https://models.test/v1', 'k', 'm', () =>
      Promise.reject(Object.assign(new Error('late'), { name: 'TimeoutError' })),
    );
    await expect(chat.chat(request)).resolves.toMatchObject({ ok: false, reason: 'timeout' });
  });

  it('refuses embeddings of the wrong size', async () => {
    const embedder = new OpenAiCompatibleEmbedder('https://models.test/v1', 'k', 'e', () =>
      reply(200, { data: [{ index: 0, embedding: [0.1, 0.2] }] }),
    );
    await expect(embedder.embed(['a'])).rejects.toThrow(
      /2 numbers; choose a model that returns 1024/,
    );
  });
});

describe('replies, guards and the local stand-ins', () => {
  it('rejects non-JSON and off-schema replies', () => {
    expect(parseJsonReply('not json', schema)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(parseJsonReply('{"ok":true,"extra":1}', schema)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
  });

  it('stops calling the model once a budget is spent', async () => {
    const model = new FakeChat(() => ({ ok: true }));
    const guarded = new GuardedChat(model, new MemoryCounter(), {
      perMinute: 100,
      perDay: 100,
      perGame: 2,
    });
    const inGame = { ...request, gameCode: 'ABCDE' };
    await expect(guarded.chat(inGame)).resolves.toMatchObject({ ok: true });
    await expect(guarded.chat(inGame)).resolves.toMatchObject({ ok: true });
    await expect(guarded.chat(inGame)).resolves.toEqual({
      ok: false,
      reason: 'budget',
      detail: 'game',
    });
    expect(model.requests).toHaveLength(2);
    const daily = new GuardedChat(model, new MemoryCounter(), {
      perMinute: 100,
      perDay: 0,
      perGame: 9,
    });
    await expect(daily.chat(request)).resolves.toMatchObject({ reason: 'budget', detail: 'day' });
    // With no model nothing is counted: a second call under a one-call budget is still 'disabled'.
    const off = new GuardedChat(NO_MODEL, new MemoryCounter(), {
      perMinute: 1,
      perDay: 1,
      perGame: 1,
    });
    await off.chat(request);
    await expect(off.chat(request)).resolves.toMatchObject({ reason: 'disabled' });
  });

  it('embeds locally into unit vectors where shared words land close', async () => {
    const [a = [], b = [], c = []] = await localEmbedder.embed([
      'Can I sell shares of an insolvent company?',
      'Insolvency: nobody may sell shares of an insolvent company.',
      'Loan Stock Matured pays one lakh rupees.',
    ]);
    const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * (y.at(i) ?? 0), 0);
    expect(a).toHaveLength(1024);
    expect(dot(a, a)).toBeCloseTo(1, 6);
    expect(dot(a, b)).toBeGreaterThan(dot(a, c));
  });
});
