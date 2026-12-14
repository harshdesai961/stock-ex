import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';

// M3's done-when test (docs/WEB_APP_PLAN.md 6): two people in two browsers play a whole game
// against each other and a bot, through the UI only. Needs the game server with the fast
// clock (GAME_CLOCK=fast), which playwright.config.ts starts.

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function newPlayer(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  return page;
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

const yourTurn = (page: Page) => page.getByText('Your turn: buy, sell, play a windfall or pass.');
const board = (page: Page) => page.getByRole('heading', { name: 'The Big Board' });

/** Waits for this player's turn, then buys 1,000 of the first company it can, or passes. */
async function takeTurn(page: Page, move: 'buy' | 'pass') {
  await expect(yourTurn(page)).toBeVisible({ timeout: 30_000 });
  if (move === 'pass') {
    await page.getByRole('button', { name: 'Pass', exact: true }).click();
    return;
  }
  await page.getByRole('button', { name: 'Buy Sanjeevani Pharma' }).click();
  const dialog = page.getByRole('dialog', { name: 'Buy Sanjeevani Pharma' });
  await dialog.getByRole('button', { name: '1,000', exact: true }).click();
  await dialog.getByRole('button', { name: /^Buy 1,000 Sanjeevani Pharma$/ }).click();
}

test('two players and a bot play a whole game through the UI', async ({ browser }) => {
  test.setTimeout(240_000);
  const host = await newPlayer(browser);
  const guest = await newPlayer(browser);

  // The host creates a private room; the guest joins it by code.
  await host.goto('/');
  await host.getByLabel(/Your nickname/).fill('Asha');
  await host.getByRole('button', { name: 'Create private game' }).click();
  await expect(host).toHaveURL(/\/room\/[A-Z1-9]{5}$/);
  const code = host.url().slice(-5);

  await guest.goto('/');
  await guest.getByLabel(/Your nickname/).fill('Kabir');
  await guest.getByLabel('Room code').fill(code);
  await guest.getByRole('button', { name: 'Join' }).click();
  await expect(guest.getByRole('heading', { name: 'On the trading floor' })).toBeVisible();

  // The host makes it a one-period game and adds a bot; the guest sees both.
  await host.getByLabel('Periods').selectOption('1');
  await host.getByRole('button', { name: 'Add bot' }).click();
  await expect(guest.getByText('Periods').locator('..')).toContainText('1');
  await expect(guest.getByText(/3 of 4 seats/)).toBeVisible();
  await expectNoAxeViolations(host);
  await expectNoAxeViolations(guest);

  // Open the Market: the countdown, then both see the table with their own cards.
  await host.getByRole('button', { name: 'Open the Market' }).click();
  await expect(board(host)).toBeVisible({ timeout: 15_000 });
  await expect(board(guest)).toBeVisible({ timeout: 15_000 });
  const hostHand = host.getByRole('heading', { name: /Your cards/ }).locator('../..');
  const guestHand = guest.getByRole('heading', { name: /Your cards/ }).locator('../..');
  await expect(hostHand.getByRole('listitem')).not.toHaveCount(0);
  expect(await hostHand.locator('.gt-cards').innerText()).not.toBe(
    await guestHand.locator('.gt-cards').innerText(),
  );

  // One move each, through the UI; the other table's tape shows the trade.
  await Promise.all([takeTurn(host, 'buy'), takeTurn(guest, 'pass')]);
  await expect(guest.getByText(/Asha bought 1,000 Sanjeevani Pharma/)).toBeVisible();
  await expectNoAxeViolations(guest);

  // A refresh mid-game puts the guest straight back in their seat.
  await guest.reload();
  await expect(board(guest)).toBeVisible({ timeout: 15_000 });
  await expect(guest.getByRole('heading', { name: /Your cards/ })).toBeVisible();

  // Nobody else moves: timeouts and bots finish the game on the fast clock.
  await expect(host.getByRole('heading', { name: 'Game over' })).toBeVisible({ timeout: 120_000 });
  await expect(guest.getByRole('heading', { name: 'Game over' })).toBeVisible();
  await expect(host.getByRole('button', { name: 'Rematch same table' })).toBeVisible();
  await expect(guest.getByRole('button', { name: 'Rematch same table' })).toHaveCount(0);
  await expect(guest.getByText('Waiting for Asha to choose a rematch.')).toBeVisible();
  await expect(guest.getByText(/Deal seed/)).toBeVisible();

  // Back to the lobby together.
  await host.getByRole('button', { name: 'Back to lobby' }).click();
  await expect(host.getByRole('button', { name: 'Open the Market' })).toBeVisible();
  await expect(guest.getByRole('heading', { name: 'On the trading floor' })).toBeVisible();
});
