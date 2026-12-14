import { expect, test } from '@playwright/test';

// Guest play vs bots (docs/WEB_APP_PLAN.md W3): from the mode select straight to a running
// table, with no stop in the lobby.

test('Start Game on the mode select lands on a running table against bots', async ({ page }) => {
  await page.goto('/play');
  await page.getByLabel('Your nickname').fill('SoloTrader');
  await page.getByText('Hard', { exact: true }).click();
  await page.getByLabel(/Players, including you/).fill('3');
  await page.getByRole('button', { name: 'Start Game' }).click();

  await expect(page).toHaveURL(/\/room\/[A-Z1-9]{5}$/);
  await expect(page.getByRole('heading', { name: 'The Big Board' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole('heading', { name: /Your cards/ })).toBeVisible();
  // Two bots and you, in seat order.
  await expect(page.locator('.gt-traders > li')).toHaveCount(3);
  // The bots move on their own: the tape fills up without anyone clicking.
  await expect(page.locator('.gt-tape > li')).not.toHaveCount(0, { timeout: 20_000 });
});
