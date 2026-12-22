import type { Rect } from '../types';
import { IDENTITY, type Matrix, multiply, toMatrix, transformBox } from './matrix';
import { coversArea, type TilingBudget, tiledPictures } from './tiling';
import type { PdfOpsCodes, TextFontMetrics, TextOp, TextPlacement } from './types';

interface GraphicsState {
  fill: string | null;
  transparentFill: boolean;
  alpha: number;
  renderMode: number;
  fontSize: number;
  ctm: Matrix;
  tm: Matrix;
  hScale: number;
  font: string;
  leading: number;
  charSpacing: number;
  wordSpacing: number;
  rise: number;
  /** Text position and start of the line, in the space of tm. */
  x: number;
  y: number;
  lineX: number;
  lineY: number;
  blendMode: string;
  softMask: boolean;
}

/** pdf.js' canvas name for the Normal / Compatible blend mode. */
const NORMAL_BLEND = 'source-over';
/** TJ adjustment (thousandths of an em, negative = move forward) treated as a word gap. */
const WORD_GAP = -200;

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

function numberAt(args: readonly unknown[], i: number): number {
  const v = args[i];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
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

function moveText(st: GraphicsState, x: number, y: number): void {
  st.lineX += x;
  st.lineY += y;
  st.x = st.lineX;
  st.y = st.lineY;
}

/** Advances the text position over the glyphs as pdf.js' canvas does, and returns the corners of the run. */
function placeGlyphs(
  st: GraphicsState,
  glyphs: unknown,
  { unit, vertical }: TextFontMetrics,
): [number, number][] {
  const { fontSize: size, charSpacing, wordSpacing, hScale } = st;
  let advance = 0;
  for (const g of Array.isArray(glyphs) ? glyphs : []) {
    if (typeof g === 'number') advance -= (g / 1000) * size;
    else if (g !== null && typeof g === 'object') {
      const { width, vmetric, isSpace } = g as {
        width?: unknown;
        vmetric?: unknown;
        isSpace?: unknown;
      };
      const w = vertical && Array.isArray(vmetric) ? vmetric[0] : width;
      if (typeof w === 'number') advance += w * unit * size;
      advance += charSpacing + (isSpace === true ? wordSpacing : 0);
    }
  }
  const { x, y } = st;
  const base = y + st.rise;
  let box: [x0: number, x1: number, y0: number, y1: number];
  if (vertical) {
    st.y += advance;
    box = [x - 0.55 * size, x + 0.55 * size, base, base + advance];
  } else {
    st.x += advance * hScale;
    box = [x, st.x, base - 0.25 * size, base + 0.85 * size];
  }
  const [a, b, c, d, e, f] = multiply(st.tm, st.ctm);
  const [x0, x1, y0, y1] = box;
  return (
    [
      [x0, y0],
      [x1, y0],
      [x0, y1],
      [x1, y1],
    ] as const
  ).map(([px, py]) => [a * px + c * py + e, b * px + d * py + f]);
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
 * rectFor(index) returns the recorded page-space bbox of an op or null (pdf.js recordedBBoxes). When fonts and the
 * codes that move the text position are given, it also gets the place that follows from the operators, for hosts
 * where pdf.js does not measure text.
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
  rectFor: (index: number, placement?: TextPlacement) => Rect | null,
  fonts?: (name: string) => TextFontMetrics | null,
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
    font: '',
    leading: 0,
    charSpacing: 0,
    wordSpacing: 0,
    rise: 0,
    x: 0,
    y: 0,
    lineX: 0,
    lineY: 0,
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
      st.x = st.y = st.lineX = st.lineY = 0;
    } else if (fn === ops.setTextMatrix) {
      const m = toMatrix(args.length >= 6 ? args : args[0]);
      if (m) {
        st.tm = m;
        st.x = st.y = st.lineX = st.lineY = 0;
      }
    } else if (fn === ops.moveText) {
      moveText(st, numberAt(args, 0), numberAt(args, 1));
    } else if (fn === ops.setLeadingMoveText) {
      st.leading = -numberAt(args, 1);
      moveText(st, numberAt(args, 0), numberAt(args, 1));
    } else if (fn === ops.nextLine) {
      moveText(st, 0, -st.leading);
    } else if (fn === ops.setLeading) {
      st.leading = numberAt(args, 0);
    } else if (fn === ops.setCharSpacing) {
      st.charSpacing = numberAt(args, 0);
    } else if (fn === ops.setWordSpacing) {
      st.wordSpacing = numberAt(args, 0);
    } else if (fn === ops.setTextRise) {
      st.rise = numberAt(args, 0);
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
      if (typeof args[0] === 'string') st.font = args[0];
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
      const metrics = fonts?.(st.font);
      const placement = metrics
        ? { font: st.font, corners: placeGlyphs(st, args[0], metrics) }
        : undefined;
      const op: TextOp = {
        index: i,
        text: glyphText(args[0]),
        fill: st.transparentFill ? null : st.fill,
        alpha: st.transparentFill ? 0 : st.alpha,
        renderMode: st.renderMode,
        fontSizePt: Math.abs(st.fontSize) * Math.hypot(trm[2], trm[3]),
        rect: rectFor(i, placement),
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

/** What walkImageRects needs to see pictures that are painted through tiling patterns. */
export interface TilingOps {
  constructPath: number;
  /** Path operators (first argument of constructPath) that fill. */
  fills: ReadonlySet<number>;
  /** The page in the space of the result. */
  area: Rect;
  /** Shared by all pages of a document. Fills it does not allow count as pictures over their whole path. */
  budget: TilingBudget;
}

/** Pictures of each pattern cell, by its operator list, which every fill with the pattern on a page shares. */
type PatternCells = Map<unknown, Rect[]>;

/**
 * Page-space rects (points, origin top-left) of the pictures an operator list paints: each is the unit square
 * under the current transform. base is the transform of the page's scale-1 viewport; image holds the codes of
 * the operators that paint one picture. Clipping is ignored, so a rect can be larger than what shows. Needs the
 * list of page.getOperatorList(): the one pdf.js renders from merges repeated images, so the recorded boxes of a
 * render do not line up with it, and an image that cannot be decoded has no recorded box at all.
 *
 * With `tiling`, a path filled with a tiling pattern whose cell draws pictures adds the places where they show
 * (within the bounding box of the path).
 */
export function walkImageRects(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
  ops: PdfOpsCodes,
  image: ReadonlySet<number>,
  base: readonly number[],
  tiling?: TilingOps,
): Rect[] {
  return imageRects(fnArray, argsArray, ops, image, base, tiling, new Map());
}

interface ImageState {
  ctm: Matrix;
  /** Space that patterns are defined in: the page's, or that of the form XObject around them. */
  origin: Matrix;
  /** Arguments of the tiling pattern that is the fill colour. */
  pattern: readonly unknown[] | null;
}

function imageRects(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
  ops: PdfOpsCodes,
  image: ReadonlySet<number>,
  base: readonly number[],
  tiling: TilingOps | undefined,
  cells: PatternCells,
): Rect[] {
  const page = toMatrix(base) ?? IDENTITY;
  const initial: ImageState = { ctm: page, origin: page, pattern: null };
  const stack: ImageState[] = [];
  let st = { ...initial };
  const apply = (m: Matrix | null) => {
    if (m) st.ctm = multiply(m, st.ctm);
  };
  const out: Rect[] = [];
  /** Fills already measured: the same pattern in the same place adds nothing. */
  const measured = new Map<unknown, Set<string>>();
  /** Set once a picture covers the whole area, when further patterns cannot add to it. */
  let full = false;
  const add = (r: Rect): void => {
    out.push(r);
    if (tiling && !full) full = coversArea(r, tiling.area);
  };

  /** pattern: ['TilingPattern', colour, operator list, matrix, bbox, xstep, ystep, …]. */
  const patternFill = (pattern: readonly unknown[], painted: Rect, t: TilingOps): void => {
    if (full) return;
    const cell = pattern[2] as Partial<Record<'fnArray' | 'argsArray', ArrayLike<unknown>>> | null;
    const bbox = transformBox(IDENTITY, pattern[4]);
    if (!cell?.fnArray || !cell.argsArray || !bbox) return;
    const fns = cell.fnArray as ArrayLike<number>;
    const inner = { ...t, area: bbox };
    const matrix = toMatrix(pattern[3]);
    let pictures = cells.get(cell);
    if (!pictures) {
      pictures = imageRects(fns, cell.argsArray, ops, image, IDENTITY, inner, cells);
      cells.set(cell, pictures);
    }
    if (pictures.length === 0) return;
    const origin = matrix ? multiply(matrix, st.origin) : st.origin;
    const { x, y, w, h } = painted;
    const key = [...origin, x, y, w, h, pattern[5], pattern[6]].join(' ');
    const seen = measured.get(cell) ?? new Set();
    if (seen.has(key)) return;
    measured.set(cell, seen.add(key));
    const tile = {
      bbox,
      xStep: Number(pattern[5]),
      yStep: Number(pattern[6]),
      pictures,
      matrix: origin,
    };
    for (const r of tiledPictures(tile, painted, t.area, t.budget)) add(r);
  };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i] ?? -1;
    const raw = argsArray[i];
    const args: readonly unknown[] = Array.isArray(raw) ? raw : [];
    if (fn === ops.save) {
      stack.push({ ...st });
    } else if (fn === ops.restore || fn === ops.paintFormXObjectEnd || fn === ops.endAnnotation) {
      st = stack.pop() ?? { ...initial };
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push({ ...st });
      apply(toMatrix(args[0]));
      st.origin = st.ctm;
    } else if (fn === ops.transform) {
      apply(toMatrix(args.length >= 6 ? args : args[0]));
    } else if (fn === ops.beginAnnotation) {
      // [id, rect, transform, matrix, …]: an appearance stream starts from the page, not the current state.
      stack.push({ ...st });
      st = { ...initial };
      apply(toMatrix(args[2]));
      apply(toMatrix(args[3]));
      st.origin = st.ctm;
    } else if (fn === ops.setFillColorN) {
      st.pattern = args[0] === 'TilingPattern' ? args : null;
    } else if (fn === ops.setFillRGBColor || fn === ops.setFillTransparent) {
      st.pattern = null;
    } else if (tiling && fn === tiling.constructPath) {
      if (!st.pattern || !tiling.fills.has(args[0] as number)) continue;
      const painted = transformBox(st.ctm, args[2]);
      if (painted) patternFill(st.pattern, painted, tiling);
    } else if (image.has(fn)) {
      const [a, b, c, d, e, f] = st.ctm;
      const x = e + Math.min(0, a) + Math.min(0, c);
      const y = f + Math.min(0, b) + Math.min(0, d);
      add({ x, y, w: Math.abs(a) + Math.abs(c), h: Math.abs(b) + Math.abs(d) });
    }
  }
  return out;
}
