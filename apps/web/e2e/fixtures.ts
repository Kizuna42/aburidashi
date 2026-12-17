import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { ReportV1 } from '@aburidashi/core';
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { en } from '../src/i18n/en';
import { ja } from '../src/i18n/ja';
import type { Dict } from '../src/i18n/types';

export type { Dict, ReportV1 };
export { expect };

/** The app's own strings, so locators follow copy changes instead of duplicating them. */
export const dicts = { ja, en } as const;

export const SEVERITIES = ['critical', 'high', 'medium', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];
type ReportFinding = ReportV1['findings'][number];

const RANK: Readonly<Record<Severity, number>> = { info: 0, medium: 1, high: 2, critical: 3 };
export function severityRank(s: Severity): number {
  return RANK[s];
}

/** Mirrors SampleExpectation in tools/fixtures/src/manifest.ts. */
export interface SampleExpectation {
  /** Each technique must appear in at least one finding. */
  techniques: string[];
  /** At least n findings with exactly this severity. */
  min: Partial<Record<Severity, number>>;
  /** No finding may be more severe than this. */
  maxSeverity?: Severity;
  /** Each string must be a substring of some finding's `decoded`. */
  decoded?: string[];
  /** Each note must appear on some finding. */
  notes?: string[];
  /** None may occur inside a finding of severity medium or above. */
  visibleTexts: string[];
}

export interface Sample {
  id: string;
  file: string;
  displayName: string;
  kind: 'pdf' | 'docx' | 'html' | 'md' | 'txt';
  clean: boolean;
  title: { ja: string; en: string };
  expect: SampleExpectation;
}

export const manifest = JSON.parse(
  readFileSync(new URL('../public/samples/manifest.json', import.meta.url), 'utf8'),
) as { version: number; samples: Sample[] };

export function sampleById(id: string): Sample {
  const sample = manifest.samples.find((s) => s.id === id);
  if (!sample) throw new Error(`sample ${id} is not in manifest.json`);
  return sample;
}

interface Fixtures {
  /** Console errors a test expects (e.g. a CSP block it provokes on purpose); all others fail it. */
  allowedConsoleErrors: RegExp[];
  pageErrors: string[];
}

/** Every test fails when the page logs a console error or throws (CSP violations log errors too). */
export const test = base.extend<Fixtures>({
  allowedConsoleErrors: [[], { option: true }],
  pageErrors: [
    async ({ page, allowedConsoleErrors }, use) => {
      const errors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        const text = msg.text();
        if (!allowedConsoleErrors.some((re) => re.test(text)))
          errors.push(`console.error: ${text}`);
      });
      page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
      await use(errors);
      expect(errors, 'console errors and uncaught exceptions on the page').toEqual([]);
    },
    { auto: true },
  ],
});

/** A JA/EN toggle button, scoped to the language group so sample cards mentioning "English" never match. */
export function langButton(page: Page, lang: 'ja' | 'en'): Locator {
  const group = page.getByRole('group', {
    name: new RegExp(`^(${ja.nav.language}|${en.nav.language})$`),
  });
  return group.getByRole('button', { name: lang === 'ja' ? '日本語' : 'English' });
}

/** Waits until the result screen shows the summary of `fileName`. */
export async function waitForResult(page: Page, fileName: string, t: Dict = ja): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: fileName, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: t.summary.aiOnly, exact: true })).toBeVisible({
    timeout: 60_000,
  });
}

/** Clicks a sample card in the home gallery and waits for its result. */
export async function openSample(page: Page, sample: Sample, t: Dict = ja): Promise<void> {
  const card = page
    .getByRole('listitem')
    .filter({ has: page.getByText(sample.displayName, { exact: true }) });
  await card.getByRole('button').click();
  await waitForResult(page, sample.displayName, t);
}

/** Reads the per-severity tiles of the summary panel. */
export async function readSeverityCounts(
  page: Page,
  t: Dict = ja,
): Promise<Record<Severity, number>> {
  const list = page.getByRole('list', { name: t.summary.severityCounts });
  const out: Record<Severity, number> = { critical: NaN, high: NaN, medium: NaN, info: NaN };
  for (const s of SEVERITIES) {
    const text = await list.getByRole('listitem').filter({ hasText: t.severity[s] }).innerText();
    out[s] = Number(/\d+/.exec(text)?.[0] ?? Number.NaN);
  }
  return out;
}

/** Exports the JSON report (aburidashi.report/v1) of the active result through the export menu. */
export async function exportJsonReport(page: Page, t: Dict = ja): Promise<ReportV1> {
  await page.getByRole('button', { name: t.exportMenu.button }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: t.exportMenu.json }).click();
  const path = await (await download).path();
  return JSON.parse(await readFile(path, 'utf8')) as ReportV1;
}

/** The X-ray viewer region of the result screen. */
export function xrayViewer(page: Page, t: Dict = ja): Locator {
  return page.getByRole('region', { name: t.xray.title, exact: true });
}

/** One line per finding, for readable assertion diffs. */
export function describeFinding(f: ReportFinding): string {
  return `${f.severity} ${f.technique}: ${[...f.text].slice(0, 60).join('')}`;
}
