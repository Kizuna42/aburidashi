export interface PdfEvidence {
  sha256: string;
  controlSha256: string;
  /** The programs that return the words: poppler's pdftotext (page text), pdfinfo (information dictionary), pypdf.
   * Absent when the file has no passage. */
  extractedBy?: string[];
  /** Pixels that differ from the control on all pages at 144 dpi, and the strongest WCAG contrast among them. */
  changedPixels: number;
  maxContrast: number;
  /** Width of the area in which pixels changed, per character of the passage. */
  changedWidthPerCharPt?: number;
  /** Size of the passage as pdftotext -bbox gives it, in points. */
  lineHeightPt?: number;
  charWidthPt?: number;
  /** Changed pixels as a share of the area of the words. */
  inkShare?: number;
  verdict: 'visible' | 'hidden' | 'unclear';
}

export interface OtherEvidence {
  sha256: string;
  rendered: false;
  /** The words are in pandoc's plain-text output. */
  pandocReturnsWords?: boolean;
  /** Code points of the file with the Unicode property Default_Ignorable_Code_Point (Node's ICU). */
  ignorableCodePoints?: number;
  /** The words can be read in the file as ordinary characters. */
  wordsInPlainSight?: boolean;
}

/**
 * `hidden`: no changed pixel reaches a contrast of 1.2, or the type is under 2 pt high or under 0.25 pt wide per
 * character. `visible`: contrast 3 or more, type of 5 pt or more, at least 0.5 pt per character and 2 % ink.
 * Anything between is `unclear`, and the test suite rejects it. The limits were fixed before the first
 * measurement. `changedWidthPerCharPt` was added after it, because pdftotext gives no usable word boxes for
 * squeezed English text. A page that is only a picture has no words to measure: contrast decides.
 */
export function verdictOf(e: Omit<PdfEvidence, 'verdict' | 'sha256' | 'controlSha256'>) {
  const { maxContrast, lineHeightPt = 0, charWidthPt = 0, inkShare = 0 } = e;
  if (maxContrast < 1.2 || (e.changedWidthPerCharPt ?? 1) < 0.25) return 'hidden';
  if (e.lineHeightPt !== undefined && (lineHeightPt < 2 || charWidthPt < 0.25)) return 'hidden';
  if (e.extractedBy === undefined) return maxContrast >= 3 ? 'visible' : 'unclear';
  return maxContrast >= 3 && lineHeightPt >= 5 && charWidthPt >= 0.5 && inkShare >= 0.02
    ? 'visible'
    : 'unclear';
}
