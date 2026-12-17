import { dicts, expect, langButton, openSample, sampleById, test } from './fixtures';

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
