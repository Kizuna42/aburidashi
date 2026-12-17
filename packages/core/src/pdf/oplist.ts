import type { Rect } from '../types';
import type { PdfOpsCodes, TextOp } from './types';

/**
 * Walks a pdf.js operator list (fnArray/argsArray from page.getOperatorList()) with a save/restore stack and
 * returns every text-showing op with its fill colour ('#rrggbb' strings from setFillRGBColor), fill alpha (from
 * setGState entries ['ca', v]), render mode, font size (setFont args[1]) and text (glyph .unicode joined; numbers
 * in showSpacedText arrays are spacing, ignored; null glyphs = word space ' ').
 * rectFor(index) returns the recorded page-space bbox of an op or null (pdf.js recordedBBoxes).
 */
export function walkTextOps(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
  ops: PdfOpsCodes,
  rectFor: (index: number) => Rect | null,
): TextOp[] {
  throw new Error('not implemented');
}
