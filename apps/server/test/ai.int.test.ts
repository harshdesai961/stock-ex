import {
  AI_QUEUE,
  AI_QUEUE_PREFIX,
  aiJobSchema,
  type AiJob,
  type BotThoughtMessage,
  type GameJob,
  type HeadlinesMessage,
  type RoomView,
} from '@stock-ex/shared';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GameGateway } from '../src/game/game.gateway.js';
import { GameStore } from '../src/game/game-store.js';
import { data, next, openRoom, send, startServer } from './support.js';

// The AI features end to end on the server side (docs/AI_PLAN.md A8 to A11): a stand-in worker
// on the real `ai` queue, so this tests the contract, the deadlines' happy path, the fallbacks
// and what reaches the table, without a model.

const ask = (url: string, body: unknown, ip: string) =>
  fetch(`${url}/api/rules/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });

describe('with FEATURE_AI off', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  beforeAll(async () => {
    server = await startServer({ addressBase: 60, env: { FEATURE_AI: false } });
  });
  afterAll(() => server.stop());

  it('says so, has no rules assistant and refuses AI players', async () => {
    const features = await fetch(`${server.url}/api/features`);
    expect(await features.json()).toEqual({ ai: false });
    const res = await ask(server.url, { question: 'How many cards?' }, '198.51.100.1');
    expect(res.status).toBe(404);
    const host = await server.client();
    await openRoom(host);
    const reply = await send(host, 'room:addBot', { level: 'llm' });
    expect(reply).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    server.disconnectAll();
  });
});

describe('with FEATURE_AI on', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  let worker: Worker;
  const jobs: AiJob[] = [];

  beforeAll(async () => {
    server = await startServer({
      addressBase: 70,
      env: { FEATURE_AI: true },
      // Queued bot moves wait a minute, so only this test's own calls move the game (other
      // test files' servers share the `game` queue and run with AI off).
      timing: { countdownMs: 100, botMinMs: 60_000, botMaxMs: 60_000 },
    });
    const redis = new Redis(server.env.REDIS_URL);
    const cached = await redis.keys('stockex:rules:*');
    if (cached.length > 0) await redis.del(...cached);
    await redis.quit();
    worker = new Worker(
      AI_QUEUE,
      (job) => {
        const parsed = aiJobSchema.parse(job.data);
        jobs.push(parsed);
        switch (parsed.kind) {
          case 'rules':
            if (parsed.question.includes('broken')) return Promise.resolve({ nonsense: true });
            return Promise.resolve({
              mode: 'answer',
              answer: 'Each player is dealt 10 cards.',
              covered: true,
              citations: [{ id: 'rules:5', title: '5. A Bargain Period', snippet: 'Deal.' }],
            });
          case 'bot':
            return Promise.resolve({
              action: { type: 'PASS' },
              thought: 'Holding steady for now.',
              source: 'model',
              modelCalls: 1,
              illegal: 0,
            });
          case 'headlines':
            return Promise.resolve({
              source: 'model',
              items: parsed.movers.map((m) => ({ companyId: m.companyId, text: 'Model headline' })),
            });
        }
      },
      {
        prefix: AI_QUEUE_PREFIX,
        connection: new Redis(server.env.REDIS_URL, { maxRetriesPerRequest: null }),
      },
    );
  });
  afterAll(async () => {
    await worker.close();
    await server.stop();
  });

  it('answers rules questions through the worker and caches them', async () => {
    expect(await (await fetch(`${server.url}/api/features`)).json()).toEqual({ ai: true });
    const first = await ask(server.url, { question: 'How many cards am I dealt?' }, '198.51.100.2');
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ mode: 'answer', covered: true });
    const asked = jobs.filter((j) => j.kind === 'rules').length;
    const again = await ask(
      server.url,
      { question: '  how many CARDS am I dealt ' },
      '198.51.100.2',
    );
    expect(await again.json()).toMatchObject({ mode: 'answer' });
    expect(jobs.filter((j) => j.kind === 'rules')).toHaveLength(asked);
  });

  it('falls back to search for a reply outside the contract, and checks input', async () => {
    const res = await ask(server.url, { question: 'a broken reply please' }, '198.51.100.3');
    expect(await res.json()).toMatchObject({ mode: 'search', answer: null });
    expect((await ask(server.url, { question: 'hi' }, '198.51.100.3')).status).toBe(400);
    expect((await ask(server.url, { question: 'x'.repeat(301) }, '198.51.100.3')).status).toBe(400);
    expect((await ask(server.url, { q: 'extra field' }, '198.51.100.3')).status).toBe(400);
  });

  it('limits each client IP to 5 questions a minute', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await ask(server.url, { question: `question ${i}` }, '198.51.100.4')).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('plays an AI bot from a redacted view and shows its thought and headlines', async () => {
    const host = await server.client({ ...server.guest(), name: 'Asha' });
    const joined = await openRoom(host);
    const code = joined.room.code;
    const added = next<RoomView>(host, 'room:state');
    data(await send(host, 'room:addBot', { level: 'llm' }));
    const bot = (await added).seats.find((m) => m?.kind === 'bot');
    expect(bot?.botLevel).toBe('llm');
    const thoughts: BotThoughtMessage[] = [];
    const headlines: HeadlinesMessage[] = [];
    host.on('game:botThought', (m: BotThoughtMessage) => thoughts.push(m));
    host.on('game:headlines', (m: HeadlinesMessage) => headlines.push(m));
    const started = next(host, 'game:state');
    data(await send(host, 'room:start'));
    await started;

    // Drive the real job handler: the bot's turns as bot jobs, the host's as timeouts (a pass).
    const store = server.app.get(GameStore);
    // runJob is private; the test calls it as the BullMQ worker would.
    const gateway = server.app.get<GameGateway, { runJob(job: GameJob): Promise<void> }>(
      GameGateway,
    );
    const runJob = (job: GameJob) => gateway.runJob(job);
    for (let step = 0; step < 40 && !headlines.some((h) => h.source === 'model'); step++) {
      const snapshot = await store.get(code);
      if (!snapshot?.timer) break;
      const version = snapshot.state.version;
      const playerId = snapshot.timer.playerIds[0] ?? '';
      await runJob(
        playerId === bot?.memberId
          ? { kind: 'bot', code, version, playerId }
          : { kind: 'timeout', code, version },
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const botJobs = jobs.filter((j) => j.kind === 'bot');
    expect(botJobs.length).toBeGreaterThan(0);
    const sent = JSON.stringify(botJobs);
    for (const secret of ['Asha', bot?.name ?? '?', joined.you.memberId, bot?.memberId ?? '?']) {
      expect(sent).not.toContain(secret);
    }
    expect(sent).toContain('"You"');
    expect(thoughts[0]).toMatchObject({
      playerId: bot?.memberId,
      thought: 'Holding steady for now.',
    });
    expect(headlines.map((h) => h.source)).toEqual(['template', 'model']);
    expect(headlines[1]?.items[0]?.text).toBe('Model headline');
    server.disconnectAll();
  });
});
