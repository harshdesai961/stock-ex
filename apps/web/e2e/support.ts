import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { acceptPolicy, createDb, createProfile, isLocalDatabaseUrl, schema } from '@stock-ex/db';
import { POLICY_VERSION } from '@stock-ex/shared';
import { loadRootEnv } from '@stock-ex/shared/env';
import { hashPassword } from 'better-auth/crypto';

// Helpers for the tests that need an account.

export type TestDb = ReturnType<typeof createDb>;

/** The database the app under test uses. Tests write to it, so only ever one on this machine. */
export function openTestDb(): TestDb {
  loadRootEnv();
  const url = process.env.DATABASE_URL ?? '';
  if (!isLocalDatabaseUrl(url)) throw new Error('DATABASE_URL must be a local database.');
  return createDb(url, { max: 1 });
}

/** Adds a confirmed email account, as if its owner had already opened the verification link. */
export async function addAccount({ db }: TestDb, name: string) {
  const userId = randomUUID();
  const email = `${userId}@example.test`;
  const password = randomUUID();
  await db.insert(schema.users).values({ id: userId, name, email, emailVerified: true });
  await db.insert(schema.accounts).values({
    id: randomUUID(),
    accountId: userId,
    providerId: 'credential',
    userId,
    password: await hashPassword(password),
  });
  await createProfile(db, userId, new Date());
  await acceptPolicy(db, userId, POLICY_VERSION);
  return { userId, email, password };
}

/** Fills in and sends the login form. The caller checks what happens next. */
export async function logIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  const form = page.getByRole('tabpanel', { name: 'Log in' });
  await form.getByLabel('Email', { exact: true }).fill(email);
  await form.getByLabel('Password', { exact: true }).fill(password);
  await form.getByRole('button', { name: 'Log in', exact: true }).click();
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Use with reduced motion, so axe doesn't measure a colour halfway through a fade. */
export async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}
