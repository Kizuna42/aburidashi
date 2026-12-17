import { defineConfig } from 'vitest/config';

/** Unit tests only: the Playwright specs in e2e/ run with `pnpm e2e`, not Vitest. */
export default defineConfig({
  test: { include: ['src/**/*.test.{ts,tsx}'], environment: 'node' },
});
