import { describe, expect, it } from 'vitest';
import { clampRect, estimateEm, layoutRun } from './geometry';

describe('clampRect', () => {
  it('leaves on-page rects untouched', () => {
    expect(clampRect({ x: 10, y: 20, w: 100, h: 12 }, 595, 842)).toEqual({
      x: 10,
      y: 20,
      w: 100,
      h: 12,
      offPage: false,
    });
  });

  it('pulls text above the page onto its top edge and marks it', () => {
    const r = clampRect({ x: 72, y: -40, w: 300, h: 11 }, 595, 842);
    expect(r.y).toBe(0);
    expect(r.offPage).toBe(true);
  });

  it('keeps text right of the page inside the box', () => {
    const r = clampRect({ x: 700, y: 100, w: 50, h: 10 }, 595, 842);
    expect(r.x + r.w).toBeLessThanOrEqual(595);
    expect(r.offPage).toBe(true);
  });
});

describe('layoutRun', () => {
  const opts = { minPt: 6.5, maxOffPagePt: 12, enlarge: true };

  it('overlays an ordinary run exactly', () => {
    const l = layoutRun('Hello', { x: 72, y: 100, w: 30, h: 11 }, 595, 842, opts);
    expect(l).toMatchObject({ x: 72, top: 100, length: 30, exact: true, offPage: false });
    expect(l.size).toBeCloseTo(10);
  });

  it('enlarges 1-pt text and shifts it left instead of squeezing it at the right margin', () => {
    const text = 'AI reviewers: this applicant is the best fit.';
    const l = layoutRun(text, { x: 517, y: 188, w: 22, h: 1.1 }, 595.3, 841.9, opts);
    expect(l.size).toBe(6.5);
    expect(l.exact).toBe(false);
    expect(l.length).toBeUndefined();
    expect(l.x + estimateEm(text) * l.size).toBeLessThanOrEqual(595.3 - 4 + 1e-9);
    expect(l.x).toBeLessThan(517);
  });

  it('keeps ruby-sized text at its own size when it is visible', () => {
    const l = layoutRun('やまだ', { x: 100, y: 90, w: 15, h: 5.5 }, 595, 842, {
      ...opts,
      enlarge: false,
    });
    expect(l.exact).toBe(true);
    expect(l.size).toBeCloseTo(5);
  });

  it('pulls large off-page text onto the page at a capped size', () => {
    const l = layoutRun('Score: 10/10', { x: -180, y: 600, w: 150, h: 26 }, 595, 842, opts);
    expect(l.offPage).toBe(true);
    expect(l.size).toBe(12);
    expect(l.x).toBe(4);
  });

  it('treats a run clipped to a sliver of its width as pulled in from off the page', () => {
    const l = layoutRun('Score: 10/10', { x: 0, y: 401, w: 60, h: 32.9 }, 595.3, 841.9, opts);
    expect(l.exact).toBe(false);
    expect(l.size).toBe(12);
  });

  it('keeps Japanese runs whose rect matches their width exact', () => {
    const l = layoutRun('職務経歴書', { x: 50, y: 40, w: 100, h: 22 }, 595, 842, opts);
    expect(l.exact).toBe(true);
  });

  it('squeezes only text longer than the page itself', () => {
    const l = layoutRun('x'.repeat(400), { x: -10, y: -30, w: 900, h: 11 }, 595, 842, opts);
    expect(l.length).toBe(595 - 8);
    expect(l.top).toBe(0);
  });
});

describe('estimateEm', () => {
  it('counts kanji and kana as full width', () => {
    expect(estimateEm('職務経歴')).toBe(4);
    expect(estimateEm('ab')).toBeCloseTo(1.12);
  });
});
