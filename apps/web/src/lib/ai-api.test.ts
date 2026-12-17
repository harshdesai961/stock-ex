import { afterEach, describe, expect, it, vi } from 'vitest';

// loadFeatures caches its answer per tab, so each test loads a fresh copy of the module.
async function freshApi() {
  vi.resetModules();
  return import('./ai-api.js');
}

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadFeatures', () => {
  it('turns AI on only when the server says so', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, { ai: true })));
    const { loadFeatures } = await freshApi();
    await expect(loadFeatures()).resolves.toEqual({ ai: true });
  });

  it.each([
    ['an error status', () => Promise.resolve(reply(500, { ai: true }))],
    ['an unexpected body', () => Promise.resolve(reply(200, { ai: 'yes' }))],
    ['no server', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('keeps AI off for %s', async (_, answer) => {
    vi.stubGlobal('fetch', vi.fn(answer));
    const { loadFeatures } = await freshApi();
    await expect(loadFeatures()).resolves.toEqual({ ai: false });
  });

  it('asks the server once per tab', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(200, { ai: true }));
    vi.stubGlobal('fetch', fetchMock);
    const { loadFeatures } = await freshApi();
    await loadFeatures();
    await loadFeatures();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('askRules', () => {
  const answer = {
    mode: 'answer',
    answer: 'The Chairman is whoever holds 100,000 shares.',
    covered: true,
    citations: [{ id: 'rules:6.1', title: 'Chairman', snippet: 'Hold 100,000 shares' }],
  };

  it('returns a checked answer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, answer)));
    const { askRules } = await freshApi();
    await expect(askRules('Who is Chairman?')).resolves.toEqual({ ok: true, answer });
  });

  it("shows the server's own message for a refused question", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(reply(429, { code: 'rate_limited', message: 'Slow down.' })),
    );
    const { askRules } = await freshApi();
    await expect(askRules('Who is Chairman?')).resolves.toEqual({
      ok: false,
      message: 'Slow down.',
    });
  });

  it('refuses a reply that is not a rules answer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, { mode: 'answer' })));
    const { askRules } = await freshApi();
    const result = await askRules('Who is Chairman?');
    expect(result.ok).toBe(false);
  });

  it('explains when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const { askRules } = await freshApi();
    await expect(askRules('Who is Chairman?')).resolves.toEqual({
      ok: false,
      message: 'Could not reach the rules assistant. Try again.',
    });
  });
});
