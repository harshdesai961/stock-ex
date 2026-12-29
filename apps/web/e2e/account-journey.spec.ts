import { randomUUID } from 'node:crypto';
import { json } from 'node:stream/consumers';
import { expect, test } from '@playwright/test';
import { deleteAccount, type AccountExport } from '@stock-ex/db';
import { SMTP_PORT } from '../playwright.config';
import { Mailbox } from './mailbox';
import { addAccount, expectNoAxeViolations, logIn, openTestDb, type TestDb } from './support';

// M4's done-when test (docs/PERSISTENCE_PLAN.md 6), all through the browser: sign up, open the
// emailed link, finish a game, find it in history, replay it, download the data and delete the
// account. Then the password reset. The app sends its emails to the mailbox in mailbox.ts.

// One worker for the file: the tests share the mailbox and its port.
test.describe.configure({ mode: 'default' });

test.describe('an account from start to end', () => {
  const mailbox = new Mailbox();
  let client: TestDb;

  test.beforeAll(async () => {
    client = openTestDb();
    await mailbox.listen(SMTP_PORT);
    // Sign-ups and reset emails are limited per address for 10 to 15 minutes; start afresh so the
    // tests can run again at once. Other limits (the export test's) stay as they are.
    await client.sql`delete from rate_limits
      where key like '%/sign-up/email' or key like '%/request-password-reset'`;
  });

  test.afterAll(async () => {
    await mailbox.close();
    await client.sql.end();
  });

  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  });

  test('sign up, play, find the game in history, replay it, download the data, delete the account', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const email = `${randomUUID()}@example.test`;
    const password = randomUUID();

    // Sign up. Turnstile runs with Cloudflare's public test keys, which always pass.
    await page.goto('/login');
    await page.getByRole('tab', { name: 'Create account' }).click();
    const form = page.getByRole('tabpanel', { name: 'Create account' });
    await form.getByLabel('Display name').fill('Asha Rao');
    await form.getByLabel('Email', { exact: true }).fill(email);
    await form.getByLabel('Password', { exact: true }).fill(password);
    await form.getByRole('checkbox', { name: /18 or older/ }).check();
    await form.getByRole('checkbox', { name: /Privacy Policy/ }).check();
    // The robot check finishes on its own a moment later; until then the button says so.
    await expect(async () => {
      await form.getByRole('button', { name: 'Create account' }).click({ timeout: 1_000 });
      await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible({
        timeout: 5_000,
      });
    }).toPass({ timeout: 40_000 });

    // The emailed link confirms the address and signs in.
    await page.goto(await mailbox.link(email, 'Confirm your email for stock-ex'));
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hello, Asha Rao');
    await expect(page.getByText('Confirmed', { exact: true })).toBeVisible();
    await expectNoAxeViolations(page);

    // A one-period game against a bot; timeouts and the bot finish it on the fast clock.
    await page.goto('/');
    await page.getByRole('button', { name: 'Create private game' }).click();
    await expect(page).toHaveURL(/\/room\/[A-Z1-9]{5}$/);
    await page.getByLabel('Periods').selectOption('1');
    await page.getByRole('button', { name: 'Add bot' }).click();
    await page.getByRole('button', { name: 'Open the Market' }).click();
    await expect(page.getByRole('heading', { name: 'Game over' })).toBeVisible({
      timeout: 120_000,
    });
    await page.getByRole('link', { name: 'View in history' }).click();
    await expect(page).toHaveURL(/\/history$/);

    // A background job saves the game, so it can appear a moment after Game Over.
    const results = page.getByRole('link', { name: 'Results and replay' });
    await expect(async () => {
      await page.reload();
      await expect(results).toHaveCount(1, { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expectNoAxeViolations(page);

    await results.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^You came (1st|2nd)$/);
    const mine = page.getByRole('row', { name: /Asha Rao \(you\)/ });
    const cash = await mine.getByRole('cell').nth(2).innerText();
    await expectNoAxeViolations(page);

    // The replay runs every move again in the browser, and ends with the cash that was saved.
    await page.getByRole('link', { name: 'Watch the replay' }).click();
    const controls = page.getByRole('region', { name: 'Replay controls' });
    await expect(controls.getByText(/^0 \/ [1-9]\d*$/)).toBeVisible();
    await controls.getByRole('button', { name: 'Forward one step' }).click();
    await expect(controls.getByText(/^1 \/ /)).toBeVisible();
    await controls.getByRole('button', { name: 'End', exact: true }).click();
    await expect(controls.getByText(/^(\d+) \/ \1$/)).toBeVisible();
    await expect(page.getByText(cash, { exact: true }).first()).toBeVisible();
    await expectNoAxeViolations(page);

    // Download my data has the account and the game.
    await page.goto('/account');
    const downloading = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download my data' }).click();
    const data = (await json(await (await downloading).createReadStream())) as AccountExport;
    expect(data.account).toMatchObject({ name: 'Asha Rao', email, emailVerified: true });
    expect(data.stats?.gamesPlayed).toBe(1);
    expect(data.games).toHaveLength(1);

    // Delete the account: the password, then the emailed link.
    await page.getByRole('button', { name: 'Delete my account…' }).click();
    await page.getByLabel('Your password').fill(password);
    await page.getByRole('button', { name: 'Email me the delete link' }).click();
    await expect(page.getByText(/Check your inbox/)).toBeVisible({ timeout: 15_000 });
    await page.goto(await mailbox.link(email, 'Confirm deleting your stock-ex account'));
    await expect(page).toHaveURL(/\/goodbye$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account is deleted');
    await expectNoAxeViolations(page);

    // Signed out, and the login no longer works.
    await page.goto('/account');
    await expect(page).toHaveURL(/\/login/);
    await logIn(page, email, password);
    await expect(page.getByText('That email and password don’t match.')).toBeVisible({
      timeout: 15_000,
    });
    expect(await client.sql`select 1 from users where email = ${email}`).toHaveLength(0);
  });

  test('a forgotten password is reset through the emailed link, which works once', async ({
    page,
  }) => {
    const { userId, email, password } = await addAccount(client, 'Forgetful');
    try {
      await page.goto('/login');
      await page.getByRole('button', { name: 'Forgot your password?' }).click();
      await page.getByLabel('Email', { exact: true }).fill(email);
      await expect(async () => {
        await page.getByRole('button', { name: 'Send reset link' }).click({ timeout: 1_000 });
        await expect(page.getByText(/a reset link is on its way/)).toBeVisible({ timeout: 5_000 });
      }).toPass({ timeout: 40_000 });

      const link = await mailbox.link(email, 'Reset your stock-ex password');
      const newPassword = randomUUID();
      await page.goto(link);
      await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
      await expectNoAxeViolations(page);
      await page.getByLabel('New password').fill(newPassword);
      await page.getByLabel('Type it again').fill(newPassword);
      await page.getByRole('button', { name: 'Save new password' }).click();
      await expect(page).toHaveURL(/\/login\?notice=reset_done$/, { timeout: 15_000 });

      await page.goto(link);
      await expect(page.getByRole('heading', { name: 'That link didn’t work' })).toBeVisible();

      await logIn(page, email, password);
      await expect(page.getByText('That email and password don’t match.')).toBeVisible({
        timeout: 15_000,
      });
      await logIn(page, email, newPassword);
      await expect(page).toHaveURL(/\/account$/, { timeout: 30_000 });
    } finally {
      await deleteAccount(client.db, userId);
    }
  });
});
