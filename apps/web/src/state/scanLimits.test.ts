import { type CoverageEntry, DEFAULT_SETTINGS, type ScanResult } from '@aburidashi/core';
import { describe, expect, it } from 'vitest';
import { coverageGaps, parsePages, verdictLevel } from './scanLimits';

const counts = (c: Partial<ScanResult['summary']['counts']> = {}) => ({
  critical: 0,
  high: 0,
  medium: 0,
  info: 0,
  ...c,
});
const result = (coverage: CoverageEntry[], c = counts()) =>
  ({ coverage, summary: { counts: c } }) as unknown as Pick<ScanResult, 'summary' | 'coverage'>;

/** The engine's detail for a PDF one page longer than the render limit (packages/core/src/pdf/engine.ts). */
const LIMIT = DEFAULT_SETTINGS.maxPerceptionPages;
const partialPdf: CoverageEntry[] = [
  { check: 'pdf-perception', status: 'partial', detail: `pages 1-${LIMIT} of ${LIMIT + 31}` },
  { check: 'pdf-structure', status: 'done' },
  { check: 'ocr', status: 'not-supported' },
];

describe('coverage gaps', () => {
  it('reads the page range the differential render covered', () => {
    expect(parsePages('pages 1-30 of 31')).toEqual({ checked: 30, total: 31 });
    expect(parsePages('pages 1-100 of 131')).toEqual({ checked: 100, total: 131 });
    expect(parsePages(`pages 1-${LIMIT} of ${LIMIT + 31}`)).toEqual({
      checked: LIMIT,
      total: LIMIT + 31,
    });
    expect(parsePages('pages 0 of 42')).toEqual({ checked: 0, total: 42 });
    expect(parsePages('optional content unreadable')).toBeUndefined();
  });

  it('lists partial and skipped checks, not the fixed not-supported ones', () => {
    const gaps = coverageGaps(partialPdf);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({
      check: 'pdf-perception',
      status: 'partial',
      pages: { checked: LIMIT, total: LIMIT + 31 },
    });
    expect(coverageGaps([{ check: 'ocr', status: 'not-supported' }])).toEqual([]);
  });
});

describe('verdictLevel', () => {
  it('is not the green "none" when a page range was only checked structurally', () => {
    expect(verdictLevel(result(partialPdf))).toBe('limited');
    expect(verdictLevel(result(partialPdf, counts({ info: 3 })))).toBe('limited');
  });

  it('is "none" only when every check ran in full', () => {
    expect(verdictLevel(result([{ check: 'unicode', status: 'done' }]))).toBe('none');
  });

  it('keeps findings first', () => {
    expect(verdictLevel(result(partialPdf, counts({ critical: 1 })))).toBe('critical');
    expect(verdictLevel(result(partialPdf, counts({ medium: 1 })))).toBe('found');
  });
});
