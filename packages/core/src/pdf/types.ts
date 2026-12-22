import type { Rect } from '../types';

/**
 * Numeric OPS codes from pdfjs-dist (pass pdfjs.OPS). The optional codes refine the walk (effective font
 * size, pattern/transparent fills, annotation appearance streams, nested marked content) when present.
 */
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
  beginMarkedContent?: number;
  transform?: number;
  beginText?: number;
  setTextMatrix?: number;
  paintFormXObjectBegin?: number;
  paintFormXObjectEnd?: number;
  setFillColorN?: number;
  setFillTransparent?: number;
  beginAnnotation?: number;
  endAnnotation?: number;
  /** Tz (horizontal scaling); without it TextOp.hScale is never set. */
  setHScale?: number;
  /** The operators that move the text position; all are needed for TextPlacement. */
  moveText?: number;
  setLeading?: number;
  setLeadingMoveText?: number;
  nextLine?: number;
  setCharSpacing?: number;
  setWordSpacing?: number;
  setTextRise?: number;
}

/** What the walk needs of a loaded font to follow the text position. */
export interface TextFontMetrics {
  /** Font units to text space: fontMatrix[0], usually 0.001. */
  unit: number;
  vertical: boolean;
}

/** Where the operators put a text op, whether or not it was painted or measured. */
export interface TextPlacement {
  /** pdf.js name of the font (page.commonObjs). */
  font: string;
  /** Corners of the run in the page's default user space (points, y grows upward, not clipped). */
  corners: [number, number][];
}

/** One text-showing operator with the graphics state it ran under. */
export interface TextOp {
  /** Index in the operator list. */
  index: number;
  text: string;
  /** '#rrggbb' or null when unknown (pattern fills etc.). */
  fill: string | null;
  /** Fill alpha (ExtGState /ca), 1 when unset; 0 for a transparent fill colour. */
  alpha: number;
  /** Text render mode 0..7 (3 = invisible). */
  renderMode: number;
  /** Effective font size in points (Tf size scaled by the text matrix and CTM when those ops are known). */
  fontSizePt: number;
  /** Page-space rect from pdf.js recordedBBoxes; null when nothing was painted. */
  rect: Rect | null;
  /** Horizontal scaling (Tz / 100) when it is not 1 and ops.setHScale was given. */
  hScale?: number;
  /**
   * Blend mode from the ExtGState /BM (pdf.js canvas name: 'multiply', 'screen', 'lighten', 'difference' …)
   * when it is not Normal.
   */
  blendMode?: string;
  /** A soft mask (/SMask) is active: the painted coverage cannot be judged from the fill alone. */
  softMask?: boolean;
  /**
   * Optional-content keys (see optionalContentKey) of every enclosing marked-content OC section, outermost
   * first, separated by single spaces. Absent outside OC sections.
   */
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
  /** null when perception was skipped for this page, or cannot be trusted for the item's font. */
  ink: InkStats | null;
  /** Marked-content optional-content id when known. */
  ocId?: string;
  /**
   * Mean colour ('#rrggbb') of the page under the item when ink is null: the normal render on pages without
   * perception, the text-free render when only the item's font is untrusted. The structural same-colour rule
   * compares the fill with it instead of assuming white paper.
   */
  bg?: string;
  /** pdf.js hasEOL: a line break follows this item in reading order. */
  eol?: boolean;
  /**
   * Axis along which the characters advance inside rect in reading order (x: left to right, y: top to
   * bottom). Absent for rotated or right-to-left runs; per-character (partial) analysis is then skipped.
   */
  axis?: 'x' | 'y';
}

export interface PdfPageInput {
  page: number;
  widthPt: number;
  heightPt: number;
  items: PdfTextItem[];
  ops: TextOp[];
  /** Optional-content keys (optionalContentKey) that are OFF in the default config. */
  hiddenOcIds: string[];
  perception: boolean;
}

export interface PdfAnnotationText {
  page: number;
  subtype: string;
  contents: string;
  rect?: Rect;
}

export interface PdfAttachmentText {
  /** File name of the embedded file. */
  name?: string;
  /** /Desc of the file specification. */
  description?: string;
  /** Decoded body when the file is text-like (text/plain, Markdown, CSV …); omit for binary files. */
  text?: string;
}

export interface PdfMetadataInput {
  /** pdf.js getMetadata().info; its Custom entry is a Map of non-standard keys. */
  info: Record<string, unknown>;
  xmp?: string | null;
  annotations: PdfAnnotationText[];
  /** Outline (bookmark) titles, flattened (doc.getOutline()). */
  outline?: string[];
  /** Embedded files (doc.getAttachments()). */
  attachments?: PdfAttachmentText[];
}
