import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * The same suite against a deployment instead of `vite preview`:
 * `E2E_BASE_URL=https://… pnpm e2e:live` (defaults to the production URL).
 */
export default defineConfig({
  ...base,
  webServer: undefined,
  workers: 3,
  use: {
    ...base.use,
    baseURL: process.env.E2E_BASE_URL ?? 'https://aburidashi.kizuna42.workers.dev',
  },
});
