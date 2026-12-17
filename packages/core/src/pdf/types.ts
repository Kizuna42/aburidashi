import type { Rect } from '../types';

/** Numeric OPS codes from pdfjs-dist (pass pdfjs.OPS). Only these are used. */
export interface PdfOpsCodes {
  save: number;
  restore: number;
  setFillRGBColor: number;
  setGState: number;
  setTextRenderingMode: number;
  setFont: number;
  showText: number;
  showSpacedText: number;
  nextLineShowText: number;
  nextLineSetSpacingShowText: number;
  beginMarkedContentProps?: number;
  endMarkedContent?: number;
}

/** One text-showing operator with the graphics state it ran under. */
export interface TextOp {
  /** Index in the operator list. */
  index: number;
  text: string;
  /** '#rrggbb' or null when unknown (pattern fills etc.). */
  fill: string | null;
  /** Fill alpha (ExtGState /ca), 1 when unset. */
  alpha: number;
  /** Text render mode 0..7 (3 = invisible). */
  renderMode: number;
  fontSizePt: number;
  /** Page-space rect from pdf.js recordedBBoxes; null when nothing was painted. */
  rect: Rect | null;
  /** Optional-content (layer) id when inside a marked-content OC section. */
  ocId?: string;
}

/** Pixel statistics for one rectangle: full render (A) vs text-free render (B). */
export interface InkStats {
  /** Pixels whose max channel delta > threshold. */
  changed: number;
  /** Pixels inspected (0 when the rect is fully outside the canvas). */
  total: number;
  /** changed / total (0 when total = 0). */
  ratio: number;
  /** Largest channel delta seen (0..255). */
  maxDelta: number;
  /** Largest WCAG contrast ratio between A and B at the same pixel (1 = identical). */
  maxContrast: number;
  /** Mean relative luminance of B (the background under the text), 0..1. */
  bgLuminance: number;
  /** Mean colour of B in the rect as '#rrggbb'. */
  bgColor: string;
  /** Per-cell changed ratios when opts.cells > 1 (cells split along the longer side). */
  cellRatios: number[];
}

/** One text item from page.getTextContent(), already mapped to page space. */
export interface PdfTextItem {
  str: string;
  rect: Rect;
  fontSizePt: number;
  /** false when the rect does not intersect the page box. */
  inPage: boolean;
  /** null when perception was skipped for this page. */
  ink: InkStats | null;
  /** Marked-content optional-content id when known. */
  ocId?: string;
}

export interface PdfPageInput {
  page: number;
  widthPt: number;
  heightPt: number;
  items: PdfTextItem[];
  ops: TextOp[];
  /** ids of optional content groups that are OFF in the default config. */
  hiddenOcIds: string[];
  perception: boolean;
}

export interface PdfAnnotationText {
  page: number;
  subtype: string;
  contents: string;
  rect?: Rect;
}

export interface PdfMetadataInput {
  info: Record<string, unknown>;
  xmp?: string | null;
  annotations: PdfAnnotationText[];
}
