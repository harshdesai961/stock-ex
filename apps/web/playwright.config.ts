import { defineConfig, devices } from '@playwright/test';

// E2E_PORT lets the tests run next to a dev server that is already using 3000.
const PORT = Number(process.env.E2E_PORT ?? 3000);
const SERVER_PORT = Number(process.env.SERVER_PORT ?? 4000);
/** Where e2e/mailbox.ts listens; the web app under test sends every email there. */
export const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? 2525);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // Axe plus tracing is slow on a page whose prices keep updating.
  timeout: 60_000,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    actionTimeout: 10_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Each reuses a server that is already running (`pnpm dev`) outside CI; otherwise it starts a
  // production build. The game server runs the fast clock (docs/WEB_APP_PLAN.md W9) so the
  // multiplayer test can finish a game. A reused `pnpm dev` server keeps the normal clock unless
  // GAME_CLOCK=fast is in .env (docs/DEVELOPMENT.md).
  webServer: [
    {
      command: 'pnpm --filter @stock-ex/server build && pnpm --filter @stock-ex/server start',
      url: `http://localhost:${SERVER_PORT}/health`,
      env: { GAME_CLOCK: 'fast', NODE_ENV: 'test' },
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      command: `pnpm build && pnpm exec next start --port ${PORT}`,
      url: `http://localhost:${PORT}/api/health`,
      // Set here, these win over .env, so a test run never sends through a real mail account.
      env: {
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(SMTP_PORT),
        SMTP_SECURE: 'false',
        SMTP_USER: '',
        SMTP_PASSWORD: '',
      },
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
  ],
});
