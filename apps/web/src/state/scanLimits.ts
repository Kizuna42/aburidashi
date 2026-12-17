import type { CheckId, CoverageEntry, ScanResult } from '@aburidashi/core';

/** A check that ran on only part of the file, or not at all. 'not-supported' is a fixed limit, not a gap. */
export interface CoverageGap {
  check: CheckId;
  status: 'partial' | 'skipped';
  /** For the PDF differential render: pages 1..checked of total got it; the rest were checked structurally. */
  pages?: { checked: number; total: number };
  detail?: string;
}

const PAGES = /^pages (?:1-)?(\d+) of (\d+)$/;

/** Reads the engine's 'pages 1-100 of 131' / 'pages 0 of 131' detail (pdf.ts, maxPerceptionPages). */
export function parsePages(detail: string | undefined): CoverageGap['pages'] {
  const m = detail ? PAGES.exec(detail.trim()) : null;
  if (!m) return undefined;
  return { checked: Number(m[1]), total: Number(m[2]) };
}

export function coverageGaps(coverage: readonly CoverageEntry[]): CoverageGap[] {
  const out: CoverageGap[] = [];
  for (const c of coverage) {
    if (c.status !== 'partial' && c.status !== 'skipped') continue;
    const gap: CoverageGap = { check: c.check, status: c.status };
    const pages = parsePages(c.detail);
    if (pages) gap.pages = pages;
    if (c.detail) gap.detail = c.detail;
    out.push(gap);
  }
  return out;
}

/**
 * The verdict the summary shows. 'limited' replaces the green 'none' when some check ran only in part, so a
 * clean-looking result never hides that part of the file was not fully examined.
 */
export type VerdictLevel = 'critical' | 'found' | 'limited' | 'none';

export function verdictLevel(result: Pick<ScanResult, 'summary' | 'coverage'>): VerdictLevel {
  const { counts } = result.summary;
  if (counts.critical > 0) return 'critical';
  if (counts.high + counts.medium > 0) return 'found';
  return coverageGaps(result.coverage).length > 0 ? 'limited' : 'none';
}
