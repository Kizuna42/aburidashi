import { dicts, expect, test } from './fixtures';

const t = dicts.ja;

test.describe('phone layout (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const path of ['/about', '/coverage']) {
    test(`${path} does not scroll the page sideways`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const { sw, cw } = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
      }));
      expect(sw).toBeLessThanOrEqual(cw);
    });
  }

  test('/about: severity row headers and section numbers do not break per character', async ({
    page,
  }) => {
    await page.goto('/about');
    const rows = page.locator('.sev-table th[scope="row"]');
    await expect(rows.first()).toBeVisible();
    for (const th of await rows.all()) {
      const r = await th.boundingBox();
      expect(r?.width ?? 0).toBeGreaterThanOrEqual(150);
    }
    for (const n of await page.locator('.doc-section__n').all()) {
      const r = await n.boundingBox();
      // "01" on one line: about one line of 0.85rem text.
      expect(r?.height ?? 99).toBeLessThan(26);
    }
  });

  test('language toggle and footer links are at least 40 px tall', async ({ page }) => {
    await page.goto('/');
    const targets = page.locator('.lang-toggle__btn, .site-footer__links a');
    await expect(targets.first()).toBeVisible();
    expect(await targets.count()).toBeGreaterThanOrEqual(5);
    for (const el of await targets.all()) {
      const r = await el.boundingBox();
      expect(r?.height ?? 0, (await el.textContent()) ?? '').toBeGreaterThanOrEqual(40);
    }
    await expect(page.getByRole('link', { name: t.how.more })).toBeVisible();
  });
});
