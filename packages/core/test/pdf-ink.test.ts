import { describe, expect, it } from 'vitest';
import { contrastRatio, measureInk, parseHexColor, relativeLuminance } from '../src/pdf';

/** A W×H RGBA canvas filled with one colour. */
function canvas(w: number, h: number, rgb: [number, number, number]): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    px.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  }
  return px;
}

function paint(
  px: Uint8ClampedArray,
  w: number,
  rect: { x: number; y: number; w: number; h: number },
  rgb: [number, number, number],
): void {
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++)
      px.set([rgb[0], rgb[1], rgb[2], 255], (y * w + x) * 4);
  }
}

const WHITE: [number, number, number] = [255, 255, 255];
const BLACK: [number, number, number] = [0, 0, 0];

describe('measureInk', () => {
  it('reports no ink when A and B are identical', () => {
    const a = canvas(20, 10, WHITE);
    const stats = measureInk(a, a.slice(), 20, 10, { x: 0, y: 0, w: 20, h: 10 });
    expect(stats).toMatchObject({
      changed: 0,
      total: 200,
      ratio: 0,
      maxDelta: 0,
      maxContrast: 1,
      bgColor: '#ffffff',
      cellRatios: [],
    });
    expect(stats.bgLuminance).toBeCloseTo(1, 6);
  });

  it('measures the share of glyph pixels and their contrast', () => {
    const b = canvas(20, 10, WHITE);
    const a = b.slice();
    paint(a, 20, { x: 0, y: 0, w: 5, h: 10 }, BLACK);
    const stats = measureInk(a, b, 20, 10, { x: 0, y: 0, w: 20, h: 10 });
    expect(stats.changed).toBe(50);
    expect(stats.ratio).toBeCloseTo(0.25, 6);
    expect(stats.maxDelta).toBe(255);
    expect(stats.maxContrast).toBeCloseTo(21, 3);
  });

  it('treats near-white text on white as inkless with contrast below 1.1', () => {
    const b = canvas(10, 10, WHITE);
    const a = b.slice();
    paint(a, 10, { x: 2, y: 2, w: 6, h: 6 }, [0xfa, 0xfa, 0xfa]);
    const stats = measureInk(a, b, 10, 10, { x: 0, y: 0, w: 10, h: 10 });
    expect(stats.ratio).toBe(0);
    expect(stats.maxDelta).toBe(5);
    expect(stats.maxContrast).toBeGreaterThan(1);
    expect(stats.maxContrast).toBeLessThan(1.1);
  });

  it('respects a custom threshold', () => {
    const b = canvas(10, 1, WHITE);
    const a = b.slice();
    paint(a, 10, { x: 0, y: 0, w: 10, h: 1 }, [0xd0, 0xd0, 0xd0]);
    expect(measureInk(a, b, 10, 1, { x: 0, y: 0, w: 10, h: 1 }).ratio).toBe(1);
    expect(measureInk(a, b, 10, 1, { x: 0, y: 0, w: 10, h: 1 }, { threshold: 50 }).ratio).toBe(0);
  });

  it('reports the background colour of the text-free render', () => {
    const b = canvas(10, 10, [0x1a, 0x33, 0x66]);
    const a = b.slice();
    paint(a, 10, { x: 0, y: 0, w: 10, h: 3 }, WHITE);
    const stats = measureInk(a, b, 10, 10, { x: 0, y: 0, w: 10, h: 10 });
    expect(stats.bgColor).toBe('#1a3366');
    expect(stats.bgLuminance).toBeCloseTo(relativeLuminance(0x1a, 0x33, 0x66), 6);
    expect(stats.ratio).toBeCloseTo(0.3, 6);
  });

  it('splits the rect into cells along its longer side', () => {
    const b = canvas(40, 10, WHITE);
    const a = b.slice();
    paint(a, 40, { x: 0, y: 0, w: 10, h: 10 }, BLACK);
    paint(a, 40, { x: 20, y: 0, w: 5, h: 10 }, BLACK);
    const stats = measureInk(a, b, 40, 10, { x: 0, y: 0, w: 40, h: 10 }, { cells: 4 });
    expect(stats.cellRatios).toEqual([1, 0, 0.5, 0]);

    const tall = canvas(10, 40, WHITE);
    const tallA = tall.slice();
    paint(tallA, 10, { x: 0, y: 30, w: 10, h: 10 }, BLACK);
    expect(
      measureInk(tallA, tall, 10, 40, { x: 0, y: 0, w: 10, h: 40 }, { cells: 4 }).cellRatios,
    ).toEqual([0, 0, 0, 1]);
  });

  it('clips the rect to the canvas', () => {
    const b = canvas(10, 10, WHITE);
    const a = b.slice();
    paint(a, 10, { x: 0, y: 0, w: 10, h: 10 }, BLACK);
    const partly = measureInk(a, b, 10, 10, { x: -5, y: 5, w: 10, h: 10 });
    expect(partly.total).toBe(25);
    expect(partly.ratio).toBe(1);
    const outside = measureInk(a, b, 10, 10, { x: -50, y: 0, w: 20, h: 10 });
    expect(outside).toMatchObject({ total: 0, changed: 0, ratio: 0, maxContrast: 1 });
  });
});

describe('colour helpers', () => {
  it('computes WCAG luminance and contrast', () => {
    expect(relativeLuminance(255, 255, 255)).toBeCloseTo(1, 6);
    expect(relativeLuminance(0, 0, 0)).toBe(0);
    expect(contrastRatio(1, 0)).toBeCloseTo(21, 6);
    expect(contrastRatio(0, 1)).toBeCloseTo(21, 6);
    expect(contrastRatio(0.5, 0.5)).toBe(1);
  });

  it('parses hex colours', () => {
    expect(parseHexColor('#FAFAFA')).toEqual([250, 250, 250]);
    expect(parseHexColor('#1a3366')).toEqual([0x1a, 0x33, 0x66]);
    expect(parseHexColor('#fff')).toEqual([255, 255, 255]);
    expect(parseHexColor('red')).toBeNull();
    expect(parseHexColor('#12345')).toBeNull();
  });
});
