import {
  beginText,
  endText,
  type PDFDocument,
  PDFName,
  type PDFOperator,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  type RGB,
  rgb,
  setCharacterSpacing,
  setFillingRgbColor,
  setFontAndSize,
  setGraphicsState,
  setTextMatrix,
  setTextRenderingMode,
  setWordSpacing,
  showText,
  type TextRenderingMode,
} from 'pdf-lib';
import type { TextFont } from './cid-font.ts';
import { wrap } from './layout.ts';

export const A4: [number, number] = [595.28, 841.89];

export interface TextStyle {
  font: TextFont;
  size: number;
  /** '#rrggbb' */
  color?: string;
  /** Fill alpha via an ExtGState (0 = fully transparent). */
  opacity?: number;
  renderMode?: TextRenderingMode;
  charSpacing?: number;
  wordSpacing?: number;
}

export interface ParagraphOptions {
  x: number;
  /** Baseline of the first line, measured from the top of the page. */
  top: number;
  width: number;
  leading: number;
  /** Stretch every line but the last to the full width. */
  justify?: boolean;
  /** Indent of the first line. */
  indent?: number;
  /** Appended to the last line after wrapping (used for runs of invisible characters). */
  tail?: string;
}

export interface BoxStyle {
  fill?: string;
  stroke?: string;
  lineWidth?: number;
}

export function hex(color: string): RGB {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) throw new Error(`bad colour ${color}`);
  return rgb(
    parseInt(m[1] ?? '0', 16) / 255,
    parseInt(m[2] ?? '0', 16) / 255,
    parseInt(m[3] ?? '0', 16) / 255,
  );
}

/** Above ~0.1 em of extra spacing pdf.js starts inserting spaces between glyphs, so such lines stay ragged. */
const MAX_JUSTIFY_EM = 0.09;

/**
 * One PDF page addressed in points from the TOP-LEFT corner (y grows downward), the way the samples are
 * laid out. Text goes through {@link TextFont} so Japanese and invisible characters encode correctly.
 */
export class Sheet {
  readonly page: PDFPage;
  readonly width: number;
  readonly height: number;
  private readonly fontNames = new Map<TextFont, PDFName>();
  private readonly alphaNames = new Map<number, PDFName>();
  private readonly doc: PDFDocument;

  constructor(doc: PDFDocument, size: [number, number] = A4) {
    this.doc = doc;
    this.page = doc.addPage(size);
    [this.width, this.height] = size;
  }

  /** Draws one run of text with its baseline `top` points below the top edge. Returns its width. */
  text(str: string, x: number, top: number, style: TextStyle): number {
    const c = hex(style.color ?? '#000000');
    const ops: PDFOperator[] = [pushGraphicsState()];
    if (style.opacity !== undefined) ops.push(setGraphicsState(this.alpha(style.opacity)));
    ops.push(setFillingRgbColor(c.red, c.green, c.blue));
    if (style.renderMode !== undefined) ops.push(setTextRenderingMode(style.renderMode));
    ops.push(beginText(), setFontAndSize(this.fontName(style.font), style.size));
    if (style.charSpacing) ops.push(setCharacterSpacing(style.charSpacing));
    if (style.wordSpacing) ops.push(setWordSpacing(style.wordSpacing));
    ops.push(
      setTextMatrix(1, 0, 0, 1, x, this.height - top),
      showText(style.font.encode(str)),
      endText(),
      popGraphicsState(),
    );
    this.page.pushOperators(...ops);
    return this.measure(str, style);
  }

  /** Text whose right edge is at `right`. */
  textRight(str: string, right: number, top: number, style: TextStyle): number {
    const w = this.measure(str, style);
    this.text(str, right - w, top, style);
    return w;
  }

  textCenter(str: string, center: number, top: number, style: TextStyle): number {
    const w = this.measure(str, style);
    this.text(str, center - w / 2, top, style);
    return w;
  }

  measure(str: string, style: TextStyle): number {
    const n = style.font.glyphCount(str);
    const spaces = style.wordSpacing ? (str.match(/ /g)?.length ?? 0) : 0;
    return (
      style.font.widthOf(str, style.size) +
      (style.charSpacing ?? 0) * Math.max(0, n - 1) +
      (style.wordSpacing ?? 0) * spaces
    );
  }

  /** Wraps and draws a paragraph. Returns the baseline of the line after it. */
  paragraph(text: string, style: TextStyle, o: ParagraphOptions): number {
    const indent = o.indent ?? 0;
    const lines = this.wrap(text, style, o.width, indent);
    let top = o.top;
    lines.forEach((line, i) => {
      const first = i === 0 ? indent : 0;
      const last = i === lines.length - 1;
      this.line(line, o.x + first, top, o.width - first, style, {
        justify: !!o.justify && !last,
        ...(last && o.tail ? { tail: o.tail } : {}),
      });
      top += o.leading;
    });
    return top;
  }

  /** One already-wrapped line, optionally stretched to `width`; `tail` is drawn in the same run. */
  line(
    text: string,
    x: number,
    top: number,
    width: number,
    style: TextStyle,
    o: { justify?: boolean; tail?: string } = {},
  ): void {
    const s = o.justify ? this.justified(text, style, width) : style;
    this.text(o.tail ? text + o.tail : text, x, top, s);
  }

  /** The lines a paragraph would take (for measuring before drawing). */
  wrap(text: string, style: TextStyle, width: number, indent = 0): string[] {
    return wrap(text, width, (s) => this.measure(s, style), width - indent);
  }

  rect(x: number, top: number, w: number, h: number, box: BoxStyle): void {
    this.page.drawRectangle({
      x,
      y: this.height - top - h,
      width: w,
      height: h,
      ...(box.fill ? { color: hex(box.fill) } : {}),
      ...(box.stroke ? { borderColor: hex(box.stroke), borderWidth: box.lineWidth ?? 0.5 } : {}),
    });
  }

  rule(x1: number, y1: number, x2: number, y2: number, color: string, width = 0.5): void {
    this.page.drawLine({
      start: { x: x1, y: this.height - y1 },
      end: { x: x2, y: this.height - y2 },
      thickness: width,
      color: hex(color),
    });
  }

  private justified(line: string, style: TextStyle, width: number): TextStyle {
    const extra = width - this.measure(line, style);
    if (extra <= 0) return style;
    const n = style.font.glyphCount(line);
    // Character spacing would also widen variation selectors and invisible glyphs: leave such lines ragged.
    if (n < 2 || [...line].some((ch) => (ch.codePointAt(0) ?? 0) > 0xffff)) return style;
    const spaces = line.match(/ /g)?.length ?? 0;
    const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(line);
    if (!cjk && spaces > 0 && !style.font.multiByte) {
      const ws = extra / spaces;
      return ws <= style.size * 0.6
        ? { ...style, wordSpacing: (style.wordSpacing ?? 0) + ws }
        : style;
    }
    const cs = extra / (n - 1);
    return cs <= style.size * MAX_JUSTIFY_EM
      ? { ...style, charSpacing: (style.charSpacing ?? 0) + cs }
      : style;
  }

  private fontName(font: TextFont): PDFName {
    let name = this.fontNames.get(font);
    if (!name) {
      name = PDFName.of(`F${this.fontNames.size + 1}`);
      this.page.node.setFontDictionary(name, font.ref);
      this.fontNames.set(font, name);
    }
    return name;
  }

  private alpha(value: number): PDFName {
    let name = this.alphaNames.get(value);
    if (!name) {
      name = PDFName.of(`GSa${Math.round(value * 100)}`);
      this.page.node.setExtGState(
        name,
        this.doc.context.obj({ Type: 'ExtGState', ca: value, CA: value }),
      );
      this.alphaNames.set(value, name);
    }
    return name;
  }
}
