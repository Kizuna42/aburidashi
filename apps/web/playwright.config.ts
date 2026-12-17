import { defineConfig, devices } from '@playwright/test';

/** Own port, so a developer's `pnpm preview` on 4173 can keep running beside the suite. */
const PORT = 4317;
const CI = Boolean(process.env.CI);

/**
 * E2E against the production build: `vite preview` serves dist/ with the same CSP and headers as
 * public/_headers (vite.config.ts). Build first (`pnpm build`); CI runs build before e2e.
 * Chromium cannot start inside the Claude sandbox on macOS; run this outside it.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['html', { open: 'never' }], ['list']] : 'list',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    // The app picks its language from navigator.languages when nothing is stored; pin it.
    locale: 'ja-JP',
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `pnpm exec vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !CI,
    timeout: 60_000,
  },
});
