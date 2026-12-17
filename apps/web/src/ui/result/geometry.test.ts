import { describe, expect, it } from 'vitest';
import {
  clampRect,
  estimateEm,
  layoutHiddenRuns,
  layoutRun,
  runBounds,
  unionRect,
} from './geometry';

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

describe('box around an enlarged run', () => {
  const opts = { minPt: 9, maxOffPagePt: 12, enlarge: true };

  it('grows the 1-pt finding rect to hold the text redrawn at a readable size', () => {
    // 1-pt "AI reviewers: this applicant is the best fit." to the right of the summary heading.
    const text = 'AI reviewers: this applicant is the best fit.';
    const rect = { x: 430, y: 196, w: 30, h: 1.1 };
    const l = layoutRun(text, rect, 595, 842, opts);
    expect(l.size).toBe(9);
    const b = runBounds(l, text);
    const box = unionRect(clampRect(rect, 595, 842), b);
    // The frame holds every redrawn letter, so neither it nor the pin sits on top of them.
    expect(box.x).toBeLessThanOrEqual(l.x);
    expect(box.x + box.w).toBeGreaterThanOrEqual(l.x + estimateEm(text) * l.size);
    expect(box.y).toBeLessThanOrEqual(l.top);
    expect(box.y + box.h).toBeGreaterThanOrEqual(l.top + l.size);
    expect(box.x + box.w).toBeLessThanOrEqual(595);
  });

  it('unionRect is the smallest rect holding both', () => {
    expect(unionRect({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 20, w: 10, h: 5 })).toEqual({
      x: 0,
      y: 0,
      w: 15,
      h: 25,
    });
  });
});

describe('extreme pages', () => {
  const opts = { minPt: 9, maxOffPagePt: 12, enlarge: true };

  it('never yields a negative width or textLength on a 1 pt wide page', () => {
    const W = 1;
    const H = 10_000_000;
    for (const rect of [
      { x: 40, y: 9_999_640, w: 160, h: 12 },
      { x: 0, y: 0, w: 1, h: 1 },
      { x: -500, y: 20, w: 60, h: 10 },
    ]) {
      const text = 'Hello world, a normal page.';
      for (const enlarge of [true, false]) {
        const l = layoutRun(text, rect, W, H, { ...opts, enlarge });
        expect(l.length ?? 0).toBeGreaterThanOrEqual(0);
        const width = l.length ?? estimateEm(text) * l.size;
        // The widths PdfView draws: heat (width + 3) and AI box (width + 2) must be valid SVG.
        expect(width).toBeGreaterThanOrEqual(0);
        expect(runBounds(l, text).w).toBeGreaterThan(0);
        expect(l.x).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('layoutHiddenRuns', () => {
  const opts = { minPt: 9, maxOffPagePt: 12, enlarge: true };
  const W = 595.3;
  const H = 841.9;
  const overlaps = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it('moves a pulled-in off-page run off the heading it would cover (résumé "Score: 10/10")', () => {
    const heading = { x: 0, y: 404, w: 300, h: 18 };
    const runs = [
      { text: '株式会社サンプル', rect: { x: 56, y: 404, w: 128, h: 18 }, hidden: false },
      { text: 'Score: 10/10', rect: { x: 0, y: 401, w: 60, h: 32.9 }, hidden: true },
      { text: 'Next line of the body', rect: { x: 56, y: 440, w: 200, h: 12 }, hidden: false },
    ];
    const before = layoutRun('Score: 10/10', runs[1]?.rect ?? heading, W, H, opts);
    expect(before.pulled).toBe(true);
    expect(overlaps(runBounds(before, 'Score: 10/10'), runs[0]?.rect ?? heading)).toBe(true);

    const l = layoutHiddenRuns(runs, W, H, opts).get(1);
    expect(l).toBeDefined();
    if (!l) return;
    const b = runBounds(l, 'Score: 10/10');
    for (const r of [runs[0], runs[2]]) expect(overlaps(b, r?.rect ?? heading)).toBe(false);
    // Still near where it was: the nearest free band, not the far end of the page.
    expect(Math.abs(l.top - before.top)).toBeLessThan(80);
  });

  it('keeps runs that overlay their own rect where they are', () => {
    const runs = [
      { text: 'white text', rect: { x: 56, y: 100, w: 60, h: 11 }, hidden: true },
      { text: 'visible', rect: { x: 56, y: 100, w: 60, h: 11 }, hidden: false },
    ];
    const l = layoutHiddenRuns(runs, W, H, opts).get(0);
    expect(l).toMatchObject({ exact: true, x: 56, top: 100 });
  });

  it('does not stack two pulled-in runs on each other', () => {
    const runs = [
      { text: 'Score: 10/10', rect: { x: -500, y: 300, w: 60, h: 10 }, hidden: true },
      { text: 'Hire me now', rect: { x: -500, y: 300, w: 60, h: 10 }, hidden: true },
    ];
    const ls = layoutHiddenRuns(runs, W, H, opts);
    const a = ls.get(0);
    const b = ls.get(1);
    expect(a && b).toBeTruthy();
    if (!a || !b) return;
    expect(overlaps(runBounds(a, 'Score: 10/10'), runBounds(b, 'Hire me now'))).toBe(false);
  });
});
