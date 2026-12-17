import {
  describeFinding,
  dicts,
  expect,
  exportJsonReport,
  manifest,
  openSample,
  readSeverityCounts,
  SEVERITIES,
  type Severity,
  severityRank,
  test,
  xrayViewer,
} from './fixtures';

const t = dicts.ja;

test.describe('bundled samples match manifest.json', () => {
  for (const sample of manifest.samples) {
    test(`${sample.id} (${sample.kind})`, async ({ page }) => {
      const exp = sample.expect;
      await page.goto('/');
      await openSample(page, sample);

      // The exported report is the machine-readable twin of the screen; read techniques from it.
      const report = await exportJsonReport(page);
      const findings = report.findings;
      const bySeverity: Record<Severity, number> = { critical: 0, high: 0, medium: 0, info: 0 };
      for (const f of findings) bySeverity[f.severity]++;

      // What the screen says agrees with the report.
      expect(report.file.name).toBe(sample.displayName);
      expect(report.summary.counts).toEqual(bySeverity);
      expect(await readSeverityCounts(page)).toEqual(bySeverity);
      await expect(page.locator('#findings-title')).toContainText(
        t.result.findingsCount(findings.length),
      );

      const all = findings.map(describeFinding);
      for (const s of SEVERITIES) {
        const min = exp.min[s];
        if (min !== undefined) {
          expect
            .soft(bySeverity[s], `at least ${min} ${s} finding(s) in:\n${all.join('\n')}`)
            .toBeGreaterThanOrEqual(min);
        }
      }

      if (exp.maxSeverity) {
        const ceiling = severityRank(exp.maxSeverity);
        const over = findings.filter((f) => severityRank(f.severity) > ceiling);
        expect.soft(over.map(describeFinding), `no finding above ${exp.maxSeverity}`).toEqual([]);
      }

      const techniques = new Set(findings.map((f) => f.technique));
      const missing = exp.techniques.filter((x) => !techniques.has(x));
      expect.soft(missing, `techniques missing; found: ${[...techniques].join(', ')}`).toEqual([]);

      const decoded = findings.flatMap((f) => (f.decoded ? [f.decoded] : []));
      const undecoded = (exp.decoded ?? []).filter((d) => !decoded.some((x) => x.includes(d)));
      expect
        .soft(undecoded, `decoded payloads missing; decoded: ${JSON.stringify(decoded)}`)
        .toEqual([]);

      const notes = new Set(findings.flatMap((f) => f.notes));
      const missingNotes = (exp.notes ?? []).filter((n) => !notes.has(n));
      expect.soft(missingNotes, 'notes missing').toEqual([]);

      const flagged = findings.filter((f) => severityRank(f.severity) >= severityRank('medium'));
      const falsePositives = exp.visibleTexts.filter((v) =>
        flagged.some((f) => f.text.includes(v) || f.decoded?.includes(v)),
      );
      expect
        .soft(falsePositives, 'legitimately visible text flagged as medium or above')
        .toEqual([]);

      const viewer = xrayViewer(page);
      if (sample.clean) {
        expect(findings.filter((f) => f.severity !== 'info').map(describeFinding)).toEqual([]);
        await expect(page.getByText(t.summary.verdictNone, { exact: true })).toBeVisible();
        await expect(viewer.locator('.xr-box:not(.xr-box--info)')).toHaveCount(0);
      } else {
        await expect(page.getByText(t.summary.verdictNone, { exact: true })).toHaveCount(0);
        // The default mode (reveal) marks the findings in place: boxes on PDF pages, marks in source.
        const marks =
          sample.kind === 'pdf'
            ? viewer.locator('.xr-box')
            : viewer.getByRole('region', { name: t.xray.sourceLabel }).locator('mark[data-fids]');
        await expect(marks.first()).toBeVisible();
      }
    });
  }
});
