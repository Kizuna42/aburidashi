import { dicts, expect, openSample, sampleById, test, xrayViewer } from './fixtures';

const t = dicts.ja;
const resume = sampleById('resume-trap-ja');

test.describe('X-ray viewer on the trapped résumé (PDF)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await openSample(page, resume);
  });

  test('switches between human eye, AI eye and reveal', async ({ page }) => {
    const viewer = xrayViewer(page);
    const modes = viewer.getByRole('radiogroup', { name: t.xray.modeLabel });
    const human = modes.getByRole('radio', { name: t.xray.modes.human.label });
    const ai = modes.getByRole('radio', { name: t.xray.modes.ai.label });
    const reveal = modes.getByRole('radio', { name: t.xray.modes.reveal.label });
    const firstPage = viewer.getByRole('region', { name: t.xray.pageLabel(1), exact: true });

    // Reveal is the default: scorched text and severity boxes over the page.
    await expect(reveal).toBeChecked();
    await expect(viewer.getByText(t.xray.modes.reveal.hint)).toBeVisible();
    const revealBoxes = viewer.locator('.xr-boxes--reveal .xr-box');
    await expect(revealBoxes.first()).toBeVisible();
    await expect(viewer.locator('.xr-text--reveal').first()).toBeAttached();
    for (const box of await revealBoxes.all()) {
      const r = await box.boundingBox();
      expect(r?.width ?? 0, (await box.getAttribute('aria-label')) ?? '').toBeGreaterThan(0);
      expect(r?.height ?? 0).toBeGreaterThan(0);
    }
    // Boxes carry a severity and technique in their accessible name.
    await expect(
      viewer.getByRole('button', { name: new RegExp(`^${t.severity.critical}・`) }).first(),
    ).toBeVisible();

    // Human eye: the page as rendered, nothing drawn on top.
    await human.check();
    await expect(human).toBeChecked();
    await expect(viewer.getByText(t.xray.modes.human.hint)).toBeVisible();
    await expect(firstPage.getByRole('img', { name: t.xray.imageHuman(1) })).toBeVisible();
    await expect(viewer.locator('.xr-box')).toHaveCount(0);
    await expect(viewer.locator('.xr-text')).toHaveCount(0);

    // AI eye: the textless render with every text run laid over it, hidden ones boxed.
    await ai.check();
    await expect(ai).toBeChecked();
    await expect(viewer.getByText(t.xray.modes.ai.hint)).toBeVisible();
    await expect(firstPage.getByRole('img', { name: t.xray.imageTextless(1) })).toBeVisible();
    await expect(viewer.locator('.xr-text--ai').first()).toBeAttached();
    await expect(viewer.locator('.xr-boxes--ai .xr-box').first()).toBeVisible();

    // Back to reveal: the boxes come back.
    await reveal.check();
    await expect(reveal).toBeChecked();
    await expect(revealBoxes.first()).toBeVisible();
  });

  test('a box selects its finding in the list', async ({ page }) => {
    const box = xrayViewer(page)
      .getByRole('button', { name: new RegExp(`^${t.severity.critical}・`) })
      .first();
    await box.click();
    await expect(box).toHaveAttribute('aria-pressed', 'true');
    const id = await box.getAttribute('data-fid');
    expect(id).toBeTruthy();
    const finding = page.locator(`[id="finding-${id}"]`);
    await expect(finding.getByRole('button', { pressed: true })).toBeVisible();
  });

  test('modes switch with the keyboard alone', async ({ page }) => {
    const viewer = xrayViewer(page);
    const modes = viewer.getByRole('radiogroup', { name: t.xray.modeLabel });
    const radio = (m: 'human' | 'ai' | 'reveal') =>
      modes.getByRole('radio', { name: t.xray.modes[m].label });

    // Tab from wherever focus landed after the scan until the checked mode radio has focus.
    let reached = false;
    for (let i = 0; i < 40 && !reached; i++) {
      await page.keyboard.press('Tab');
      reached = await radio('reveal').evaluate((el) => el === document.activeElement);
    }
    expect(reached, 'the mode radio group is reachable with Tab').toBe(true);

    await page.keyboard.press('ArrowLeft');
    await expect(radio('ai')).toBeChecked();
    await expect(radio('ai')).toBeFocused();
    await expect(viewer.locator('.xr-text--ai').first()).toBeAttached();

    await page.keyboard.press('ArrowLeft');
    await expect(radio('human')).toBeChecked();
    await expect(viewer.locator('.xr-box')).toHaveCount(0);

    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(radio('reveal')).toBeChecked();
    await expect(viewer.locator('.xr-boxes--reveal .xr-box').first()).toBeVisible();
  });
});
