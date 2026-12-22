import type { Rect } from '../types';
import type { PdfOpsCodes, TextOp } from './types';

type Matrix = [number, number, number, number, number, number];

interface GraphicsState {
  fill: string | null;
  transparentFill: boolean;
  alpha: number;
  renderMode: number;
  fontSize: number;
  ctm: Matrix;
  tm: Matrix;
  hScale: number;
  blendMode: string;
  softMask: boolean;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** pdf.js' canvas name for the Normal / Compatible blend mode. */
const NORMAL_BLEND = 'source-over';
/** TJ adjustment (thousandths of an em, negative = move forward) treated as a word gap. */
const WORD_GAP = -200;

/** m1 then m2 (PDF row-vector convention). */
function multiply(m1: Matrix, m2: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + b1 * c2,
    a1 * b2 + b1 * d2,
    c1 * a2 + d1 * c2,
    c1 * b2 + d1 * d2,
    e1 * a2 + f1 * c2 + e2,
    e1 * b2 + f1 * d2 + f2,
  ];
}

function toMatrix(v: unknown): Matrix | null {
  if (v === null || typeof v !== 'object' || !('length' in v)) return null;
  const arr = v as ArrayLike<unknown>;
  if (arr.length < 6) return null;
  const out: number[] = [];
  for (let i = 0; i < 6; i++) {
    const n = arr[i];
    if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    out.push(n);
  }
  return out as Matrix;
}

function hexByte(v: number): string {
  return Math.max(0, Math.min(255, Math.round(v)))
    .toString(16)
    .padStart(2, '0');
}

function fillColor(args: readonly unknown[]): string | null {
  const first = args[0];
  if (typeof first === 'string') return /^#[0-9a-f]{6}$/i.test(first) ? first.toLowerCase() : null;
  const [r, g, b] = args;
  if (typeof r === 'number' && typeof g === 'number' && typeof b === 'number') {
    const scale = Math.max(r, g, b) <= 1 ? 255 : 1;
    return `#${hexByte(r * scale)}${hexByte(g * scale)}${hexByte(b * scale)}`;
  }
  return null;
}

function glyphText(glyphs: unknown): string {
  if (!Array.isArray(glyphs)) return '';
  let s = '';
  const space = () => {
    if (s && !/\s$/u.test(s)) s += ' ';
  };
  for (const g of glyphs) {
    if (g === null) space();
    else if (typeof g === 'number') {
      if (g <= WORD_GAP) space();
    } else if (typeof g === 'object') {
      const { unicode, isSpace } = g as { unicode?: unknown; isSpace?: unknown };
      if (typeof unicode === 'string' && unicode) s += unicode;
      else if (isSpace === true) space();
    }
  }
  return s;
}

/**
 * Stable key for a pdf.js optional-content descriptor (the second argument of beginMarkedContentProps 'OC':
 * {type:'OCG', id} or {type:'OCMD', ids, policy, expression}). The web engine uses the same key to list the
 * groups and membership dictionaries that are hidden in the default configuration.
 */
export function optionalContentKey(props: unknown): string | null {
  if (props === null || typeof props !== 'object') return null;
  const p = props as {
    type?: unknown;
    id?: unknown;
    ids?: unknown;
    policy?: unknown;
    expression?: unknown;
  };
  if (p.type === 'OCG' && typeof p.id === 'string') return p.id.replace(/\s+/gu, '_');
  if (p.type === 'OCMD') {
    const body = JSON.stringify({
      ids: p.ids ?? null,
      policy: p.policy ?? null,
      expression: p.expression ?? null,
    });
    return `ocmd:${body.replace(/\s+/gu, '_')}`;
  }
  return null;
}

/**
 * Walks a pdf.js operator list (fnArray/argsArray from page.getOperatorList()) with a save/restore stack and
 * returns every text-showing op with its fill colour ('#rrggbb' strings from setFillRGBColor), fill alpha (from
 * setGState entries ['ca', v]), render mode, font size (setFont args[1]) and text (glyph .unicode joined; numbers
 * in showSpacedText arrays are spacing, ignored; null glyphs = word space ' ').
 * rectFor(index) returns the recorded page-space bbox of an op or null (pdf.js recordedBBoxes).
 *
 * The ExtGState blend mode ('BM') and soft mask ('SMask') and, when ops.setHScale is given, the horizontal
 * scaling (Tz) are recorded on each op when they differ from the defaults.
 *
 * Refinements: a TJ gap of at least 0.2 em becomes a space so words stay apart; the font size is scaled by the
 * text matrix and CTM when ops.transform/setTextMatrix are given; text drawn inside annotation appearance
 * streams (beginAnnotation…endAnnotation) is skipped because it is not part of the page's text content.
 */
export function walkTextOps(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
  ops: PdfOpsCodes,
  rectFor: (index: number) => Rect | null,
): TextOp[] {
  const textOps = new Set([
    ops.showText,
    ops.showSpacedText,
    ops.nextLineShowText,
    ops.nextLineSetSpacingShowText,
  ]);
  const stack: GraphicsState[] = [];
  let st: GraphicsState = {
    fill: '#000000',
    transparentFill: false,
    alpha: 1,
    renderMode: 0,
    fontSize: 0,
    ctm: IDENTITY,
    tm: IDENTITY,
    hScale: 1,
    blendMode: NORMAL_BLEND,
    softMask: false,
  };
  const marked: (string | null)[] = [];
  let annotationDepth = 0;
  const out: TextOp[] = [];

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const raw = argsArray[i];
    const args: readonly unknown[] = Array.isArray(raw) ? raw : [];
    if (fn === ops.save) {
      stack.push(st);
      st = { ...st };
    } else if (fn === ops.restore) {
      st = stack.pop() ?? st;
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push(st);
      const m = toMatrix(args[0]);
      st = { ...st, ctm: m ? multiply(m, st.ctm) : st.ctm };
    } else if (fn === ops.paintFormXObjectEnd) {
      st = stack.pop() ?? st;
    } else if (fn === ops.transform) {
      const m = toMatrix(args.length >= 6 ? args : args[0]);
      if (m) st.ctm = multiply(m, st.ctm);
    } else if (fn === ops.beginText) {
      st.tm = IDENTITY;
    } else if (fn === ops.setTextMatrix) {
      const m = toMatrix(args.length >= 6 ? args : args[0]);
      if (m) st.tm = m;
    } else if (fn === ops.setFillRGBColor) {
      st.fill = fillColor(args);
      st.transparentFill = false;
    } else if (fn === ops.setFillColorN) {
      st.fill = null;
      st.transparentFill = false;
    } else if (fn === ops.setFillTransparent) {
      st.fill = null;
      st.transparentFill = true;
    } else if (fn === ops.setGState) {
      const entries = args[0];
      if (Array.isArray(entries)) {
        for (const entry of entries) {
          if (!Array.isArray(entry)) continue;
          const [key, value] = entry as unknown[];
          if (key === 'ca' && typeof value === 'number') st.alpha = value;
          else if (key === 'BM' && typeof value === 'string') st.blendMode = value;
          else if (key === 'SMask')
            st.softMask = value === true || (!!value && typeof value === 'object');
        }
      }
    } else if (fn === ops.setTextRenderingMode) {
      if (typeof args[0] === 'number') st.renderMode = args[0];
    } else if (fn === ops.setHScale) {
      if (typeof args[0] === 'number' && Number.isFinite(args[0])) st.hScale = args[0] / 100;
    } else if (fn === ops.setFont) {
      if (typeof args[1] === 'number') st.fontSize = args[1];
    } else if (fn === ops.beginMarkedContentProps) {
      marked.push(args[0] === 'OC' ? optionalContentKey(args[1]) : null);
    } else if (fn === ops.beginMarkedContent) {
      marked.push(null);
    } else if (fn === ops.endMarkedContent) {
      marked.pop();
    } else if (fn === ops.beginAnnotation) {
      annotationDepth++;
    } else if (fn === ops.endAnnotation) {
      annotationDepth = Math.max(0, annotationDepth - 1);
    } else if (fn !== undefined && textOps.has(fn) && annotationDepth === 0) {
      const trm = multiply(st.tm, st.ctm);
      const op: TextOp = {
        index: i,
        text: glyphText(args[0]),
        fill: st.transparentFill ? null : st.fill,
        alpha: st.transparentFill ? 0 : st.alpha,
        renderMode: st.renderMode,
        fontSizePt: Math.abs(st.fontSize) * Math.hypot(trm[2], trm[3]),
        rect: rectFor(i),
      };
      if (st.hScale !== 1) op.hScale = st.hScale;
      if (st.blendMode !== NORMAL_BLEND) op.blendMode = st.blendMode;
      if (st.softMask) op.softMask = true;
      const oc = marked.filter((k): k is string => k !== null);
      if (oc.length > 0) op.ocId = oc.join(' ');
      out.push(op);
    }
  }
  return out;
}

/**
 * Page-space rects (points, origin top-left) of the pictures an operator list paints: each is the unit square
 * under the current transform. base is the transform of the page's scale-1 viewport; image holds the codes of
 * the operators that paint one picture. Clipping is ignored, so a rect can be larger than what shows. Needs the
 * list of page.getOperatorList(): the one pdf.js renders from merges repeated images, so the recorded boxes of a
 * render do not line up with it, and an image that cannot be decoded has no recorded box at all.
 */
export function walkImageRects(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
  ops: PdfOpsCodes,
  image: ReadonlySet<number>,
  base: readonly number[],
): Rect[] {
  const page = toMatrix(base) ?? IDENTITY;
  const stack: Matrix[] = [];
  let ctm = page;
  const apply = (m: Matrix | null) => {
    if (m) ctm = multiply(m, ctm);
  };
  const out: Rect[] = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i] ?? -1;
    const raw = argsArray[i];
    const args: readonly unknown[] = Array.isArray(raw) ? raw : [];
    if (fn === ops.save) {
      stack.push(ctm);
    } else if (fn === ops.restore || fn === ops.paintFormXObjectEnd || fn === ops.endAnnotation) {
      ctm = stack.pop() ?? page;
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push(ctm);
      apply(toMatrix(args[0]));
    } else if (fn === ops.transform) {
      apply(toMatrix(args.length >= 6 ? args : args[0]));
    } else if (fn === ops.beginAnnotation) {
      // [id, rect, transform, matrix, …]: an appearance stream starts from the page, not the current state.
      stack.push(ctm);
      ctm = page;
      apply(toMatrix(args[2]));
      apply(toMatrix(args[3]));
    } else if (image.has(fn)) {
      const [a, b, c, d, e, f] = ctm;
      const x = e + Math.min(0, a) + Math.min(0, c);
      const y = f + Math.min(0, b) + Math.min(0, d);
      out.push({ x, y, w: Math.abs(a) + Math.abs(c), h: Math.abs(b) + Math.abs(d) });
    }
  }
  return out;
}
