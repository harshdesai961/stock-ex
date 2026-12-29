import { expect, test } from '@playwright/test';

// Account pages and privacy rights (docs/PERSISTENCE_PLAN.md 6), for a visitor without an account.
// The signed-in data export is in export.spec.ts; account deletion, whose link arrives by email,
// is covered at the database level by the server's history.int.test.ts.

test('history and account pages send a signed-out visitor to log in', async ({ page }) => {
  for (const path of ['/history', '/account']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
  }
});

test('a saved game is not found without a session', async ({ page }) => {
  await page.goto('/history/00000000-0000-4000-8000-000000000001/replay');
  await expect(page).toHaveURL(/\/login/);
});

test('the data export refuses a request without a session', async ({ request }) => {
  const response = await request.get('/api/account/export');
  expect(response.status()).toBe(401);
  expect(response.headers()['cache-control']).toContain('no-store');
});

test('sign-up needs the policy box, separate from the 18+ box', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('tab', { name: 'Create account' }).click();
  const form = page.getByRole('tabpanel', { name: 'Create account' });
  const age = form.getByRole('checkbox', { name: /18 or older/ });
  const policy = form.getByRole('checkbox', { name: /Privacy Policy/ });
  await expect(age).not.toBeChecked();
  await expect(policy).not.toBeChecked();
  await expect(form.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
    'href',
    '/privacy',
  );
});

test('the footer links every legal page', async ({ page }) => {
  await page.goto('/');
  const legal = page.getByRole('navigation', { name: 'Legal' });
  for (const name of ['Privacy Policy', 'Terms of Use', 'Community guidelines']) {
    await expect(legal.getByRole('link', { name })).toBeVisible();
  }
  await legal.getByRole('link', { name: 'Grievances and contact' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/grievances/i);
  await expect(page.getByText(/needs a legal review/i)).toBeVisible();
});
