import type { Rect } from '../types';
import type { InkStats } from './types';

export interface InkOptions {
  /** Channel delta that counts as visible change (default 32). */
  threshold?: number;
  /** Split the rect into this many cells along its longer side (default 1). */
  cells?: number;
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
  throw new Error('not implemented');
}

/** WCAG relative luminance of an sRGB colour (0..255 channels). */
export function relativeLuminance(r: number, g: number, b: number): number {
  throw new Error('not implemented');
}

/** WCAG contrast ratio of two luminances (>= 1). */
export function contrastRatio(l1: number, l2: number): number {
  throw new Error('not implemented');
}

/** '#rrggbb' → [r,g,b] or null. */
export function parseHexColor(hex: string): [number, number, number] | null {
  throw new Error('not implemented');
}
