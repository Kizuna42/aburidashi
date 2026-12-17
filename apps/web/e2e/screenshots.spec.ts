import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { dicts, expect, langButton, openSample, sampleById, test, xrayViewer } from './fixtures';

/**
 * README screenshots → docs/images/. Skipped unless SCREENSHOTS=1:
 *   SCREENSHOTS=1 pnpm --filter @aburidashi/web exec playwright test screenshots
 */
const OUT = fileURLToPath(new URL('../../../docs/images/', import.meta.url));
const DESKTOP = { width: 1440, height: 900 };
const t = dicts.ja;

test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1 to write docs/images/*.png');
// No reveal sweep: the reveal mode is drawn in its final state at once.
test.use({ reducedMotion: 'reduce', colorScheme: 'light' });

/** Waits until every eager page image has decoded, so no blank sheet ends up in a picture. */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    await document.fonts.ready;
    const imgs = [...document.querySelectorAll('img')].filter((i) => i.loading !== 'lazy');
    await Promise.all(imgs.map((i) => i.decode().catch(() => undefined)));
  });
}

async function home(page: Page, lang: 'ja' | 'en'): Promise<void> {
  await page.goto('/');
  if (lang === 'en') await langButton(page, 'en').click();
  await expect(page.getByRole('listitem').getByRole('button').first()).toBeVisible();
  await settle(page);
}

test.describe('desktop', () => {
  test.use({ viewport: DESKTOP });

  test('home (ja)', async ({ page }) => {
    await home(page, 'ja');
    await page.screenshot({ path: `${OUT}home-ja.png` });
  });

  test('home (en)', async ({ page }) => {
    await home(page, 'en');
    await page.screenshot({ path: `${OUT}home-en.png` });
  });

  test('result in reveal mode (ja)', async ({ page }) => {
    await page.goto('/');
    await openSample(page, sampleById('resume-trap-ja'));
    const viewer = xrayViewer(page);
    await expect(viewer.getByRole('radio', { name: t.xray.modes.reveal.label })).toBeChecked();
    await expect(viewer.locator('.xr-box').first()).toBeVisible();
    await settle(page);
    await page.screenshot({ path: `${OUT}result-reveal-ja.png` });
  });

  test('result in AI-eye mode (ja)', async ({ page }) => {
    await page.goto('/');
    await openSample(page, sampleById('resume-trap-ja'));
    const viewer = xrayViewer(page);
    await viewer.getByRole('radio', { name: t.xray.modes.ai.label }).check();
    await expect(viewer.locator('.xr-text--ai').first()).toBeAttached();
    await expect(viewer.locator('.xr-boxes--ai .xr-box').first()).toBeVisible();
    await settle(page);
    // Same framing as the reveal shot, so the two read as a before/after pair.
    await page.screenshot({ path: `${OUT}result-ai-eye-ja.png` });
  });
});

test.describe('mobile', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

  test('home (ja)', async ({ page }) => {
    await home(page, 'ja');
    await page.screenshot({ path: `${OUT}home-mobile-ja.png` });
  });
});
