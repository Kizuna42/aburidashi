import { readFile } from 'node:fs/promises';
import {
  dicts,
  expect,
  exportJsonReport,
  langButton,
  openSample,
  sampleById,
  test,
} from './fixtures';

const { ja, en } = dicts;
const heroTitle = (d: typeof ja) => d.hero.titleLead + d.hero.titleReveal + d.hero.titleTail;

test.describe('language', () => {
  test('JA/EN toggle switches the page and survives a reload', async ({ page }) => {
    await page.goto('/');
    const h1 = page.getByRole('heading', { level: 1 });
    const jaButton = langButton(page, 'ja');
    const enButton = langButton(page, 'en');

    // ja-JP browser, nothing stored: Japanese.
    await expect(h1).toHaveText(heroTitle(ja));
    await expect(jaButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(page).toHaveTitle(ja.meta.titleHome);

    await enButton.click();
    await expect(h1).toHaveText(heroTitle(en));
    await expect(enButton).toHaveAttribute('aria-pressed', 'true');
    await expect(jaButton).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle(en.meta.titleHome);
    await expect(page.getByRole('heading', { name: en.samples.title })).toBeVisible();

    // The choice is stored (localStorage) and wins over the browser language after a reload.
    await page.reload();
    await expect(h1).toHaveText(heroTitle(en));
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await jaButton.click();
    await expect(h1).toHaveText(heroTitle(ja));
    await page.reload();
    await expect(h1).toHaveText(heroTitle(ja));
    await expect(page.getByRole('heading', { name: ja.samples.title })).toBeVisible();
  });

  test.describe('with an English browser', () => {
    test.use({ locale: 'en-US' });

    test('starts in English when nothing is stored', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(heroTitle(en));
      await expect(langButton(page, 'en')).toHaveAttribute('aria-pressed', 'true');
    });
  });

  test('PDF coverage follows the language on a narrow screen without reloading', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/');
    await openSample(page, sampleById('resume-clean-ja'));
    await page.locator('.summary__meta summary').click();
    const list = page.locator('.coverage-list');
    await expect(list).toContainText(/しおり \d+ 件、添付ファイル \d+ 件/);
    await expect(list).not.toContainText('attachments');
    const raw = await exportJsonReport(page);
    expect(raw.coverage.find((item) => item.check === 'pdf-metadata')?.detail).toBe(
      'outline 0, attachments 0',
    );
    await page.getByRole('button', { name: ja.exportMenu.button }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: ja.exportMenu.markdown }).click();
    const markdown = await readFile(await (await download).path(), 'utf8');
    expect(markdown).toContain('しおり 0 件、添付ファイル 0 件');
    expect(markdown).not.toContain('outline 0, attachments 0');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360,
    );
    await langButton(page, 'en').click();
    await expect(list).toContainText(/outline \d+, attachments \d+/);
    await page.setViewportSize({ width: 320, height: 720 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await langButton(page, 'ja').click();
    await expect(list).toContainText('添付ファイル');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  });

  test('switching language on the result screen relabels it in place', async ({ page }) => {
    const sample = sampleById('agents-md-trap');
    await page.goto('/');
    await openSample(page, sample);
    await langButton(page, 'en').click();

    await expect(page.getByRole('heading', { level: 1, name: sample.displayName })).toBeVisible();
    await expect(page.getByText(en.result.heading, { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: en.summary.aiOnly, exact: true })).toBeVisible();
    const modes = page.getByRole('radiogroup', { name: en.xray.modeLabel });
    await expect(modes.getByRole('radio', { name: en.xray.modes.reveal.label })).toBeChecked();
    await expect(page).toHaveTitle(en.meta.titleResult(sample.displayName));
  });
});
