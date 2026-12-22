import { describe, expect, it } from 'vitest';
import { coversShare } from '../src/pdf/engine-helpers';
import { IDENTITY, invert, multiply } from '../src/pdf/matrix';
import { coversArea, type Tile, tiledPictures, tilingBudget } from '../src/pdf/tiling';
import { cpuMs } from './cpu';

const PAGE = { x: 0, y: 0, w: 400, h: 800 };
const tile = (over: Partial<Tile> = {}): Tile => ({
  bbox: { x: 0, y: 0, w: 100, h: 100 },
  xStep: 100,
  yStep: 100,
  pictures: [{ x: 0, y: 0, w: 100, h: 100 }],
  matrix: IDENTITY,
  ...over,
});
const share = (t: Tile, painted = PAGE): number => {
  const area = tiledPictures(t, painted, PAGE, tilingBudget()).reduce(
    (sum, r) => sum + r.w * r.h,
    0,
  );
  return area / (PAGE.w * PAGE.h);
};

describe('tiledPictures', () => {
  it('measures how much of the painted area shows a picture', () => {
    expect(share(tile())).toBe(1);
    expect(share(tile(), { x: 0, y: 0, w: 400, h: 400 })).toBeCloseTo(0.5);
    expect(share(tile({ pictures: [{ x: 0, y: 0, w: 50, h: 50 }] }))).toBeCloseTo(0.25, 1);
    expect(share(tile({ xStep: 200, yStep: 200 }))).toBeCloseTo(0.25, 1);
    expect(share(tile({ pictures: [] }))).toBe(0);
  });

  it('follows the matrix, negative steps and tiles that overlap', () => {
    expect(share(tile({ matrix: [0, 2, -2, 0, 30, 40], xStep: -100 }))).toBe(1);
    const strip = {
      bbox: { x: 0, y: 0, w: 100, h: 100 },
      pictures: [{ x: 50, y: 0, w: 50, h: 100 }],
    };
    expect(share(tile({ ...strip, xStep: 50 }))).toBe(1);
  });

  it('paints nothing with a flattened matrix or an empty cell', () => {
    expect(share(tile({ matrix: [1, 0, 0, 0, 0, 0] }))).toBe(0);
    expect(share(tile({ bbox: { x: 0, y: 0, w: 0, h: 0 }, xStep: 0 }))).toBe(0);
  });

  it('hands coversShare the cells it measured', () => {
    const page = { width: PAGE.w, height: PAGE.h };
    expect(coversShare(tiledPictures(tile(), PAGE, PAGE, tilingBudget()), page, 1)).toBe(true);
    const half = tiledPictures(tile(), { x: 0, y: 0, w: 400, h: 400 }, PAGE, tilingBudget());
    expect(coversShare(half, page, 0.5)).toBe(true);
    expect(coversShare(half, page, 0.51)).toBe(false);
  });
});

describe('the work of a document', () => {
  const small = [{ x: 0, y: 0, w: 1, h: 1 }];
  const dense = tile({
    xStep: 12.5,
    yStep: 12.5,
    pictures: Array.from({ length: 64 }, (_, i) => ({ x: i, y: i, w: 1, h: 1 })),
  });

  it('is bounded over 1,000 pages of 64 dense fills', { timeout: 120_000 }, async () => {
    const budget = tilingBudget();
    const ms = await cpuMs(() => {
      for (let i = 0; i < 64_000; i++) tiledPictures(dense, PAGE, PAGE, budget);
    });
    expect(ms).toBeLessThan(6000);
    expect(budget.left).toBeGreaterThanOrEqual(0);
  });

  it('allows an ordinary pattern on each of 1,000 pages', () => {
    const budget = tilingBudget();
    for (let i = 0; i < 1000; i++) tiledPictures(tile({ pictures: small }), PAGE, PAGE, budget);
    expect(tiledPictures(tile({ pictures: small }), PAGE, PAGE, budget)).not.toEqual([PAGE]);
  });

  it('counts the whole path as a picture when nothing is left', () => {
    const box = { x: 0, y: 0, w: 400, h: 300 };
    expect(tiledPictures(tile({ pictures: small }), box, PAGE, { left: 10 })).toEqual([box]);
    expect(tiledPictures(tile({ pictures: [] }), box, PAGE, { left: 0 })).toEqual([]);
  });

  it('costs nothing outside the page', () => {
    const budget = { left: 10 };
    expect(tiledPictures(tile(), { x: 500, y: 0, w: 9, h: 9 }, PAGE, budget)).toEqual([]);
    expect(budget.left).toBe(10);
  });
});

describe('coversArea', () => {
  it('needs every cell', () => {
    expect(coversArea(PAGE, PAGE)).toBe(true);
    expect(coversArea({ x: 1, y: 1, w: 398, h: 798 }, PAGE)).toBe(true);
    expect(coversArea({ x: 0, y: 0, w: 390, h: 800 }, PAGE)).toBe(false);
    expect(coversArea({ x: 0, y: 20, w: 400, h: 780 }, PAGE)).toBe(false);
  });
});

describe('invert', () => {
  it('undoes a matrix', () => {
    const inverse = invert([2, 1, -1, 3, 10, 20]);
    expect(inverse).not.toBeNull();
    multiply([2, 1, -1, 3, 10, 20], inverse ?? IDENTITY).forEach((v, i) => {
      expect(v).toBeCloseTo(IDENTITY[i] ?? 0);
    });
  });
});
