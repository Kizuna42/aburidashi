import type { AiTextSegment, Finding, PageTextItem, Settings } from '../types';
import type { PdfPageInput, TextOp } from './types';

export interface PdfPageAnalysis {
  findings: Finding[];
  aiText: AiTextSegment[];
  /** Positioned items for the X-ray view (hidden flag + finding ids). */
  items: PageTextItem[];
  bodyFontMedianPt: number;
}

/**
 * Decides, for every text item on a page, whether a human can see it, and why not:
 * 1. !inPage → off-page (certain).
 * 2. ocId in hiddenOcIds → hidden-layer (certain).
 * 3. perception && ink.ratio < minInkRatio && ink.maxContrast < minContrast → hidden; cause from the matched op:
 *    renderMode 3 → render-invisible; alpha 0 → transparent; fill contrast vs ink.bgColor < minContrast →
 *    same-color (contrast < 1.1) or low-contrast; else → covered (painted over / clipped). certain.
 * 4. perception && partially hidden (>= 50% of non-space cells without ink while others have ink) → covered,
 *    likely, note 'partial'.
 * 5. fontSizePt < minFontPt, or (< 3pt and < 0.3 × body median) → tiny-font (likely), even when inked.
 * 6. !perception → only structural rules (render mode 3, alpha 0, fill white on assumed white page → likely),
 *    note 'beyond-perception-limit'.
 * Ops that match no text item (pdf.js drops off-page text from getTextContent) become off-page /
 * render-invisible findings using op.rect when available.
 * Each finding: scanUnicode on the text too, phrase hits, rate(). Body font median = median fontSizePt of
 * visible items weighted by character count.
 */
export function analyzePdfPage(
  input: PdfPageInput,
  settings: Settings,
  idFactory: () => string,
): PdfPageAnalysis {
  throw new Error('not implemented');
}

/** Greedy in-order matching of text items to ops by normalized text containment. Returns op per item (or null). */
export function matchItemsToOps(
  items: readonly { str: string }[],
  ops: readonly TextOp[],
): (TextOp | null)[] {
  throw new Error('not implemented');
}
