import type { Rect } from '../types';
import type { InkStats } from './types';

export interface InkOptions {
  /** Channel delta that counts as visible change (default 32). */
  threshold?: number;
  /** Split the rect into this many cells along its longer side (default 1). */
  cells?: number;
}

const LINEAR: Float64Array = (() => {
  const t = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    t[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return t;
})();

function channelToLinear(v: number): number {
  const i = Math.round(v);
  if (i <= 0) return 0;
  if (i >= 255) return 1;
  return LINEAR[i] ?? 0;
}

/** Pixel luminance from 8-bit channels via the lookup table (hot path of measureInk). */
function lum8(px: Uint8ClampedArray, i: number): number {
  return (
    0.2126 * (LINEAR[px[i] ?? 0] ?? 0) +
    0.7152 * (LINEAR[px[i + 1] ?? 0] ?? 0) +
    0.0722 * (LINEAR[px[i + 2] ?? 0] ?? 0)
  );
}

function toHex(v: number): string {
  return Math.max(0, Math.min(255, Math.round(v)))
    .toString(16)
    .padStart(2, '0');
}

/**
 * Compares RGBA buffers A (full render) and B (text-free render) of the same size inside rectPx
 * (device pixels, clipped to the canvas). Pure and allocation-light: runs in a Worker or Node.
 */
export function measureInk(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  width: number,
  height: number,
  rectPx: Rect,
  opts?: InkOptions,
): InkStats {
  const threshold = opts?.threshold ?? 32;
  const cells = Math.max(1, Math.floor(opts?.cells ?? 1));
  const x0 = Math.max(0, Math.floor(rectPx.x));
  const y0 = Math.max(0, Math.floor(rectPx.y));
  const x1 = Math.min(width, Math.ceil(rectPx.x + rectPx.w));
  const y1 = Math.min(height, Math.ceil(rectPx.y + rectPx.h));
  const cellChanged = cells > 1 ? new Uint32Array(cells) : null;
  const cellTotal = cells > 1 ? new Uint32Array(cells) : null;
  const alongX = rectPx.w >= rectPx.h;
  const span = alongX ? rectPx.w : rectPx.h;
  const origin = alongX ? rectPx.x : rectPx.y;

  let changed = 0;
  let total = 0;
  let maxDelta = 0;
  let maxContrast = 1;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumLum = 0;
  for (let y = y0; y < y1; y++) {
    let row = (y * width + x0) * 4;
    for (let x = x0; x < x1; x++, row += 4) {
      const ar = a[row] ?? 0;
      const ag = a[row + 1] ?? 0;
      const ab = a[row + 2] ?? 0;
      const br = b[row] ?? 0;
      const bg = b[row + 1] ?? 0;
      const bb = b[row + 2] ?? 0;
      const d = Math.max(Math.abs(ar - br), Math.abs(ag - bg), Math.abs(ab - bb));
      const lb = lum8(b, row);
      total++;
      sumR += br;
      sumG += bg;
      sumB += bb;
      sumLum += lb;
      if (d > maxDelta) maxDelta = d;
      if (d > 0) {
        const c = contrastRatio(lum8(a, row), lb);
        if (c > maxContrast) maxContrast = c;
      }
      const hit = d > threshold;
      if (hit) changed++;
      if (cellChanged && cellTotal) {
        const pos = (alongX ? x : y) + 0.5 - origin;
        const ci = Math.min(cells - 1, Math.max(0, Math.floor((pos / span) * cells)));
        cellTotal[ci] = (cellTotal[ci] ?? 0) + 1;
        if (hit) cellChanged[ci] = (cellChanged[ci] ?? 0) + 1;
      }
    }
  }

  const cellRatios: number[] = [];
  if (cellChanged && cellTotal) {
    for (let i = 0; i < cells; i++) {
      const t = cellTotal[i] ?? 0;
      cellRatios.push(t ? (cellChanged[i] ?? 0) / t : 0);
    }
  }
  if (total === 0) {
    return {
      changed: 0,
      total: 0,
      ratio: 0,
      maxDelta: 0,
      maxContrast: 1,
      bgLuminance: 1,
      bgColor: '#ffffff',
      cellRatios,
    };
  }
  return {
    changed,
    total,
    ratio: changed / total,
    maxDelta,
    maxContrast,
    bgLuminance: sumLum / total,
    bgColor: `#${toHex(sumR / total)}${toHex(sumG / total)}${toHex(sumB / total)}`,
    cellRatios,
  };
}

/** WCAG relative luminance of an sRGB colour (0..255 channels). */
export function relativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * channelToLinear(r) + 0.7152 * channelToLinear(g) + 0.0722 * channelToLinear(b);
}

/** WCAG contrast ratio of two luminances (>= 1). */
export function contrastRatio(l1: number, l2: number): number {
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/** '#rrggbb' → [r,g,b] or null. */
export function parseHexColor(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  const digits = m?.[1];
  if (!digits) return null;
  const full =
    digits.length === 3
      ? digits
          .split('')
          .map((c) => c + c)
          .join('')
      : digits;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}
