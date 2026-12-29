import { randomUUID } from 'node:crypto';
import { json } from 'node:stream/consumers';
import { expect, test } from '@playwright/test';
import { deleteAccount, saveFinishedGame, type AccountExport } from '@stock-ex/db';
import { DEFAULT_SETTINGS } from '@stock-ex/engine';
import { POLICY_VERSION } from '@stock-ex/shared';
import { addAccount, logIn, openTestDb, type TestDb } from './support';

// "Download my data" for a signed-in person (docs/PERSISTENCE_PLAN.md P12), M4's done-when.
// It adds a confirmed account and a saved game to the database, then logs in through the form.
// The journey from sign-up to deletion, emailed links included, is in account-journey.spec.ts.
// What a shared game may say about the other players is checked in the server's history.int.test.ts.

test.describe('data export', () => {
  let client: TestDb;
  let userId: string;
  let email: string;
  let password: string;

  test.beforeEach(async () => {
    client = openTestDb();
    const { db } = client;
    ({ userId, email, password } = await addAccount(client, 'Asha'));
    const seat = { botName: null, botLevel: null };
    await saveFinishedGame(
      db,
      {
        gameId: randomUUID(),
        roomCode: 'ABCDE',
        settings: { ...DEFAULT_SETTINGS, periods: 1 },
        seed: '0123456789abcdef0123456789abcdef',
        rulesVersion: 1,
        startedAt: Date.now() - 60_000,
        finishedAt: Date.now(),
        seats: [
          {
            ...seat,
            seat: 0,
            playerId: 'm_000000000000',
            kind: 'account',
            userId,
            finalCash: 600_000,
            finalNetWorth: 900_000,
            placement: 1,
          },
          {
            ...seat,
            seat: 1,
            playerId: 'm_111111111111',
            kind: 'guest',
            userId: null,
            finalCash: 500_000,
            finalNetWorth: 800_000,
            placement: 2,
          },
        ],
        log: [{ kind: 'TIMEOUT' }],
      },
      true,
    );
  });

  test.afterEach(async () => {
    await deleteAccount(client.db, userId);
    await client.sql.end();
  });

  test('a signed-in person downloads their own data, three times an hour', async ({ page }) => {
    await logIn(page, email, password);
    // Checking a password is slow on purpose (scrypt), and slower still next to the other tests.
    await expect(page).toHaveURL(/\/account$/, { timeout: 30_000 });

    const downloading = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download my data' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^stock-ex-my-data-\d{4}-\d{2}-\d{2}\.json$/);

    const data = (await json(await download.createReadStream())) as AccountExport;
    expect(data).toMatchObject({
      format: 'stock-ex account export',
      version: 1,
      account: { name: 'Asha', email, emailVerified: true },
      signInMethods: [{ provider: 'email and password' }],
      profile: { policyVersion: POLICY_VERSION },
      stats: { gamesPlayed: 1, wins: 1, averagePlacement: 1, bestNetWorth: 900_000 },
      games: [
        {
          periods: 1,
          players: 2,
          seat: 'Seat 1',
          placement: 1,
          finalCash: 600_000,
          finalNetWorth: 900_000,
        },
      ],
    });
    expect(data.profile?.ageConfirmedAt).toBeTruthy();
    // The session this browser just opened, without the token that would let someone use it.
    expect(data.sessions).toHaveLength(1);
    expect(Object.keys(data.sessions[0] ?? {}).sort()).toEqual([
      'browser',
      'createdAt',
      'expiresAt',
      'ipAddress',
    ]);

    // The click was the first of three an hour; the fourth is refused.
    for (const status of [200, 200, 429]) {
      const response = await page.request.get('/api/account/export');
      expect(response.status()).toBe(status);
      expect(response.headers()['cache-control']).toContain('no-store');
    }
  });
});
