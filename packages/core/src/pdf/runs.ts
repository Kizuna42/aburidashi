import type { Hiddenness, Rect, Settings, Technique } from '../types';
import { contrastRatio, parseHexColor, relativeLuminance } from './ink';
import { type Alignment, alignItemsToOps, type ItemPiece } from './match';
import type { InkStats, PdfPageInput, PdfTextItem, TextOp } from './types';

/** Fill/background contrast below which the fill counts as the background colour itself. */
const SAME_COLOR_CONTRAST = 1.1;
/** Fill alpha at or below which text is treated as transparent. */
export const TRANSPARENT_ALPHA = 0.05;
/** Relative tiny-font rule: below this absolute size AND below TINY_REL × body median. */
const TINY_ABS_PT = 3;
const TINY_REL = 0.3;
/** Partial hiding: share of non-space characters without ink. */
const PARTIAL_SHARE = 0.5;
/** A piece (one op's share of a merged item) is hidden when this share of its characters has no ink. */
const PIECE_HIDDEN_SHARE = 0.8;
/** An inkless run at the start or end of an item counts from this many non-space characters. */
const EDGE_RUN_CHARS = 4;
/** Hidden runs shorter than this (non-space characters) are cell noise, not hiding. */
const MIN_HIDDEN_RUN = 2;
/** A page whose text is mostly render-mode 3 is a scanned page with an OCR text layer. */
const OCR_LAYER_SHARE = 0.7;
const OCR_LAYER_MIN_CHARS = 20;
/** Faint text at least this large reads as a watermark: low contrast by design, not concealment. */
const WATERMARK_PT = 24;
/** Second tiny-font tier: below this size and below TINY_POSSIBLE_REL × body median the text is 'possible'. */
const TINY_POSSIBLE_PT = 4;
const TINY_POSSIBLE_REL = 0.35;
/** Average advance per character below this share of the font size: glyphs squeezed to nothing (Tz 0). */
const SQUEEZED_EM = 0.1;
/** Horizontal scaling (Tz / 100) at or below which glyphs are an unreadable sliver. */
const SQUEEZED_HSCALE = 0.1;
/** A squeezed item whose whole advance is below this many points shows nothing at all. */
const SQUEEZED_ABS_PT = 1;
/**
 * Mean luminance of the background under an OCR word below which a scanned image lies under it (blank paper is
 * about 1). An invisible layer over blank paper mirrors nothing a human sees, so it is not an OCR layer.
 */
const OCR_BACKDROP_LUMINANCE = 0.97;
const OCR_BACKDROP_SHARE = 0.5;
type Rgb = readonly [number, number, number];
const WHITE_RGB: Rgb = [255, 255, 255];
export const INVISIBLE_MODES: ReadonlySet<number> = new Set([3, 7]);
const FILL_MODES: ReadonlySet<number> = new Set([0, 2, 4, 6]);

export interface Verdict {
  technique: Technique;
  hiddenness: Hiddenness;
  op: TextOp | null;
  /** Only part of the item (or op) is hidden. */
  partial: boolean;
}

/** A slice [start, end) (code points) of one item with a single visibility verdict; null = visible. */
export interface Run {
  item: number;
  start: number;
  end: number;
  text: string;
  rect: Rect;
  verdict: Verdict | null;
  inkRatio: number | null;
}

/** Everything the per-page rules need. */
export interface PageContext {
  input: PdfPageInput;
  settings: Settings;
  align: Alignment;
  hiddenOc: ReadonlySet<string>;
}

export function pageContext(input: PdfPageInput, settings: Settings): PageContext {
  return {
    input,
    settings,
    align: alignItemsToOps(input.items, input.ops),
    hiddenOc: new Set(input.hiddenOcIds),
  };
}

export const nonSpaceLength = (s: string): number => s.replace(/\s+/gu, '').length;

export function isOcHidden(ctx: PageContext, oc: string | undefined): boolean {
  return !!oc && oc.split(' ').some((k) => ctx.hiddenOc.has(k));
}

function fillLuminance(fill: string | null | undefined): number | null {
  const rgb = fill ? parseHexColor(fill) : null;
  return rgb ? relativeLuminance(rgb[0], rgb[1], rgb[2]) : null;
}

/** The op that contributed most characters to an item. */
function mainOp(ctx: PageContext, pieces: readonly ItemPiece[]): TextOp | null {
  let best: ItemPiece | null = null;
  for (const p of pieces) if (!best || p.end - p.start > best.end - best.start) best = p;
  return best ? (ctx.input.ops[best.op] ?? null) : null;
}

/** Why ink is missing, from the operator state (rule 3). */
function causeOf(ctx: PageContext, op: TextOp | null, ink: InkStats, sizePt: number): Technique {
  const { minFontPt } = ctx.settings;
  if (!op) return sizePt < minFontPt ? 'tiny-font' : 'no-ink';
  if (INVISIBLE_MODES.has(op.renderMode)) return 'render-invisible';
  if (op.alpha <= TRANSPARENT_ALPHA) return 'transparent';
  if (sizePt < minFontPt) return 'tiny-font';
  const faint = fillVerdict(ctx, op, parseHexColor(ink.bgColor) ?? WHITE_RGB);
  if (faint) return faint;
  // Partly transparent paint that still left some ink is faint, not covered by something else.
  if (op.alpha < 1 && ink.maxDelta > 0) return 'low-contrast';
  return op.rect === null ? 'no-ink' : 'covered';
}

/** One channel (0..1) of a separable PDF blend mode: backdrop b, source s. */
function blendChannel(mode: string, b: number, s: number): number | null {
  const multiply = (x: number, y: number) => x * y;
  const screen = (x: number, y: number) => x + y - x * y;
  const hardLight = (bb: number, ss: number) =>
    ss <= 0.5 ? multiply(bb, 2 * ss) : screen(bb, 2 * ss - 1);
  switch (mode) {
    case 'multiply':
      return multiply(b, s);
    case 'screen':
      return screen(b, s);
    case 'overlay':
      return hardLight(s, b);
    case 'darken':
      return Math.min(b, s);
    case 'lighten':
      return Math.max(b, s);
    case 'color-dodge':
      return b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s));
    case 'color-burn':
      return b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
    case 'hard-light':
      return hardLight(b, s);
    case 'soft-light': {
      if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
      const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
      return b + (2 * s - 1) * (d - b);
    }
    case 'difference':
      return Math.abs(b - s);
    case 'exclusion':
      return b + s - 2 * b * s;
    default:
      return null;
  }
}

/**
 * The colour a spec-compliant viewer paints for a fill over a backdrop (0..255 channels), with the fill alpha
 * and blend mode applied. Hue, saturation and color take the backdrop's luminosity, so over a neutral backdrop
 * they leave it unchanged; luminosity takes the source's. null when the mode is unknown.
 */
function paintedColor(fill: Rgb, alpha: number, mode: string | undefined, bg: Rgb): Rgb | null {
  let mixed: Rgb = fill;
  if (mode && mode !== 'source-over') {
    if (mode === 'hue' || mode === 'saturation' || mode === 'color') mixed = bg;
    else if (mode !== 'luminosity') {
      const out = [0, 1, 2].map((k) =>
        blendChannel(mode, (bg[k] ?? 255) / 255, (fill[k] ?? 0) / 255),
      );
      if (out.some((v) => v === null)) return null;
      mixed = out.map((v) => (v ?? 0) * 255) as unknown as Rgb;
    }
  }
  const a = Math.max(0, Math.min(1, alpha));
  return [0, 1, 2].map((k) => (mixed[k] ?? 0) * a + (bg[k] ?? 255) * (1 - a)) as unknown as Rgb;
}

/** same-color / low-contrast from the painted fill (alpha and blend mode applied) against bg, else null. */
function fillVerdict(ctx: PageContext, op: TextOp, bg: Rgb): 'same-color' | 'low-contrast' | null {
  if (!FILL_MODES.has(op.renderMode)) return null;
  const fill = op.fill ? parseHexColor(op.fill) : null;
  if (!fill) return null;
  const painted = paintedColor(fill, op.alpha, op.blendMode, bg);
  if (!painted) return null;
  const c = contrastRatio(
    relativeLuminance(painted[0], painted[1], painted[2]),
    relativeLuminance(bg[0], bg[1], bg[2]),
  );
  if (c < SAME_COLOR_CONTRAST) return 'same-color';
  if (c < ctx.settings.minContrast) return 'low-contrast';
  return null;
}

/**
 * Text drawn with a non-Normal blend mode whose painted colour vanishes into the backdrop (black text with
 * Screen or Lighten on white paper). pdf.js does not always honour blend modes on text, so the ink measured in
 * its render cannot be trusted for these; the verdict comes from the operator state ('likely').
 */
function blendVerdict(
  ctx: PageContext,
  op: TextOp | null,
  bg: string | undefined,
): 'same-color' | 'low-contrast' | null {
  if (!op?.blendMode || op.blendMode === 'source-over') return null;
  return fillVerdict(ctx, op, (bg ? parseHexColor(bg) : null) ?? WHITE_RGB);
}

/**
 * Glyphs squeezed horizontally to (almost) nothing — Tz 0, or an advance far below the font size — are not
 * readable, yet extractors return the text. 'certain' when the whole item is narrower than a point.
 */
function squeezedVerdict(item: PdfTextItem, op: TextOp | null): Hiddenness | null {
  const chars = Array.from(item.str).length;
  if (nonSpaceLength(item.str) < MIN_HIDDEN_RUN || item.fontSizePt <= 0) return null;
  const { w, h } = item.rect;
  const advance = item.axis === 'y' ? h : item.axis === 'x' ? w : Math.max(w, h);
  if (advance < SQUEEZED_ABS_PT) return 'certain';
  if (op?.hScale !== undefined && op.hScale <= SQUEEZED_HSCALE) return 'likely';
  if (item.axis && advance / chars < SQUEEZED_EM * item.fontSizePt) return 'likely';
  return null;
}

/** Rule 6: operator state only; the background is item.bg when measured, else white paper. */
function structuralVerdict(
  ctx: PageContext,
  op: TextOp | null,
  bg: string | undefined,
): Verdict | null {
  if (!op) return null;
  const v = (technique: Technique, hiddenness: Hiddenness): Verdict => ({
    technique,
    hiddenness,
    op,
    partial: false,
  });
  if (INVISIBLE_MODES.has(op.renderMode)) return v('render-invisible', 'certain');
  if (op.alpha <= TRANSPARENT_ALPHA) return v('transparent', 'certain');
  const faint = fillVerdict(ctx, op, (bg ? parseHexColor(bg) : null) ?? WHITE_RGB);
  if (faint) return v(faint, 'likely');
  return null;
}

function subRect(item: PdfTextItem, len: number, start: number, end: number): Rect {
  const r = item.rect;
  if (len <= 0 || (start === 0 && end === len)) return r;
  if (item.axis === 'y') {
    return { x: r.x, y: r.y + (r.h * start) / len, w: r.w, h: (r.h * (end - start)) / len };
  }
  return { x: r.x + (r.w * start) / len, y: r.y, w: (r.w * (end - start)) / len, h: r.h };
}

/**
 * Rule 4: splits an item whose ink covers only part of its characters into visible and hidden runs.
 * Characters are mapped to ink cells along item.axis. A character range is hidden when it comes from its own
 * op and has (almost) no ink, when most of the item has no ink, or when it is an inkless run of at least
 * EDGE_RUN_CHARS at the start or end of the item. Returns null when nothing is partially hidden.
 */
function partialRuns(ctx: PageContext, i: number, item: PdfTextItem, ink: InkStats): Run[] | null {
  const cells = ink.cellRatios;
  if (cells.length < 2 || !item.axis) return null;
  if ((item.axis === 'x') !== item.rect.w >= item.rect.h) return null;
  const chars = Array.from(item.str);
  const pieces = ctx.align.pieces[i] ?? [];
  const len = chars.length;
  const cellOf = (ci: number) => Math.min(cells.length - 1, Math.floor((ci * cells.length) / len));
  const space = chars.map((c) => /\s/u.test(c));
  const inked = chars.map((_, ci) => (cells[cellOf(ci)] ?? 0) >= ctx.settings.minInkRatio);
  const nonSpace = space.filter((s) => !s).length;
  const inkless = chars.filter((_, ci) => !space[ci] && !inked[ci]).length;
  if (inkless === 0 || inkless === nonSpace) return null;

  const hidden = chars.map(() => false);
  const mark = (from: number, to: number) => {
    for (let ci = from; ci < to; ci++) if (!space[ci]) hidden[ci] = true;
  };
  if (pieces.length > 1) {
    for (const p of pieces) {
      let ns = 0;
      let il = 0;
      for (let ci = p.start; ci < p.end; ci++) {
        if (space[ci]) continue;
        ns++;
        if (!inked[ci]) il++;
      }
      if (ns >= MIN_HIDDEN_RUN && il >= PIECE_HIDDEN_SHARE * ns) mark(p.start, p.end);
    }
  }
  if (inkless >= PARTIAL_SHARE * nonSpace) {
    for (let ci = 0; ci < len; ci++) if (!space[ci] && !inked[ci]) hidden[ci] = true;
  }
  const edgeRun = (from: number, step: number): number => {
    let count = 0;
    let ci = from;
    for (; ci >= 0 && ci < len; ci += step) {
      if (space[ci]) continue;
      if (inked[ci]) break;
      count++;
    }
    return count >= EDGE_RUN_CHARS ? ci : from;
  };
  const head = edgeRun(0, 1);
  if (head !== 0) mark(0, head);
  const tail = edgeRun(len - 1, -1);
  if (tail !== len - 1) mark(tail + 1, len);

  const runs: Run[] = [];
  const push = (start: number, end: number, isHidden: boolean) => {
    if (end <= start) return;
    const text = chars.slice(start, end).join('');
    const prev = runs[runs.length - 1];
    if (!isHidden && prev && prev.verdict === null) {
      prev.end = end;
      prev.text += text;
      prev.rect = subRect(item, len, prev.start, end);
      return;
    }
    let verdict: Verdict | null = null;
    let inkRatio = ink.ratio;
    if (isHidden) {
      const at = chars.findIndex((c, ci) => ci >= start && !/\s/u.test(c));
      const piece = pieces.find((p) => at >= p.start && at < p.end);
      const op = piece ? (ctx.input.ops[piece.op] ?? null) : mainOp(ctx, pieces);
      verdict = {
        technique: causeOf(ctx, op, ink, item.fontSizePt),
        hiddenness: 'likely',
        op,
        partial: true,
      };
      const c0 = cellOf(start);
      const c1 = cellOf(end - 1);
      let sum = 0;
      for (let c = c0; c <= c1; c++) sum += cells[c] ?? 0;
      inkRatio = sum / (c1 - c0 + 1);
    }
    runs.push({
      item: i,
      start,
      end,
      text,
      rect: subRect(item, len, start, end),
      verdict,
      inkRatio,
    });
  };
  // Each hidden stretch runs from its first to its last hidden character; spaces inside it are kept.
  let ci = 0;
  let visibleFrom = 0;
  while (ci < len) {
    if (!hidden[ci]) {
      ci++;
      continue;
    }
    let end = ci;
    let last = ci;
    while (end < len && (hidden[end] || space[end])) {
      if (hidden[end]) last = end;
      end++;
    }
    if (nonSpaceLength(chars.slice(ci, last + 1).join('')) >= MIN_HIDDEN_RUN) {
      push(visibleFrom, ci, false);
      push(ci, last + 1, true);
      visibleFrom = last + 1;
    }
    ci = last + 1;
  }
  if (!runs.some((r) => r.verdict)) return null;
  push(visibleFrom, len, false);
  return runs;
}

/** Rules 1–4 and 6 for one item; whitespace-only items have no runs. */
function classifyItem(ctx: PageContext, i: number): Run[] {
  const { input, settings } = ctx;
  const item = input.items[i];
  if (!item?.str.trim()) return [];
  const op = mainOp(ctx, ctx.align.pieces[i] ?? []);
  const whole = (verdict: Verdict | null): Run[] => [
    {
      item: i,
      start: 0,
      end: Array.from(item.str).length,
      text: item.str,
      rect: item.rect,
      verdict,
      inkRatio: item.ink?.ratio ?? null,
    },
  ];
  const v = (technique: Technique, hiddenness: Hiddenness): Verdict => ({
    technique,
    hiddenness,
    op,
    partial: false,
  });
  if (!item.inPage) return whole(v('off-page', 'certain'));
  if (isOcHidden(ctx, item.ocId ?? op?.ocId)) return whole(v('hidden-layer', 'certain'));
  const squeezed = squeezedVerdict(item, op);
  if (squeezed) return whole(v('tiny-font', squeezed));
  const ink = input.perception ? item.ink : null;
  const blended = blendVerdict(ctx, op, ink?.bgColor ?? item.bg);
  if (blended) return whole(v(blended, 'likely'));
  if (!ink || ink.total === 0) return whole(structuralVerdict(ctx, op, item.bg));
  const watermark = item.fontSizePt >= WATERMARK_PT;
  if (ink.ratio < settings.minInkRatio && ink.maxContrast < settings.minContrast) {
    const cause = causeOf(ctx, op, ink, item.fontSizePt);
    return whole(v(cause, cause === 'low-contrast' && watermark ? 'possible' : 'certain'));
  }
  if (ink.maxContrast < settings.minContrast)
    return whole(v('low-contrast', watermark ? 'possible' : 'likely'));
  return partialRuns(ctx, i, item, ink) ?? whole(null);
}

function weightedMedian(samples: readonly [value: number, weight: number][]): number {
  const sorted = samples.filter(([, w]) => w > 0).sort((a, b) => a[0] - b[0]);
  const total = sorted.reduce((sum, [, w]) => sum + w, 0);
  let acc = 0;
  for (const [v, w] of sorted) {
    acc += w;
    if (acc * 2 >= total) return v;
  }
  return 0;
}

/**
 * Runs for every item (same order as input.items), the body font median (font size of visible text weighted by
 * character count, 0.1 pt) and rule 5 (tiny fonts) applied to the runs that are otherwise visible.
 */
export function classifyItems(ctx: PageContext): { runs: Run[][]; bodyMedianPt: number } {
  const { items } = ctx.input;
  const runs = items.map((_, i) => classifyItem(ctx, i));
  const samples: [number, number][] = [];
  runs.forEach((itemRuns, i) => {
    const item = items[i];
    if (!item?.inPage) return;
    for (const r of itemRuns)
      if (!r.verdict) samples.push([item.fontSizePt, nonSpaceLength(r.text)]);
  });
  const bodyMedianPt = Math.round(weightedMedian(samples) * 10) / 10;
  const { minFontPt } = ctx.settings;
  runs.forEach((itemRuns, i) => {
    const size = items[i]?.fontSizePt ?? 0;
    const tiny = size < minFontPt || (size < TINY_ABS_PT && size < TINY_REL * bodyMedianPt);
    // 3–4 pt beside a normal body is a faint grey line to a person and plain text to an extractor.
    const small = size < TINY_POSSIBLE_PT && size < TINY_POSSIBLE_REL * bodyMedianPt;
    if (!tiny && !small) return;
    const op = mainOp(ctx, ctx.align.pieces[i] ?? []);
    const hiddenness: Hiddenness = tiny ? 'likely' : 'possible';
    for (const r of itemRuns) {
      r.verdict ??= { technique: 'tiny-font', hiddenness, op, partial: false };
    }
  });
  return { runs, bodyMedianPt };
}

/** A scanned page with an OCR text layer: most of its text is drawn in an invisible render mode. */
export function isOcrLayerPage(ctx: PageContext): boolean {
  let all = 0;
  let invisible = 0;
  let measured = 0;
  let overImage = 0;
  ctx.input.items.forEach((item, i) => {
    const pieces = ctx.align.pieces[i] ?? [];
    if (pieces.length === 0) {
      all += nonSpaceLength(item.str);
      return;
    }
    const chars = Array.from(item.str);
    const backdrop = backdropLuminance(ctx, item);
    for (const p of pieces) {
      const n = nonSpaceLength(chars.slice(p.start, p.end).join(''));
      all += n;
      if (!INVISIBLE_MODES.has(ctx.input.ops[p.op]?.renderMode ?? 0)) continue;
      invisible += n;
      if (backdrop === null) continue;
      measured += n;
      if (backdrop < OCR_BACKDROP_LUMINANCE) overImage += n;
    }
  });
  if (invisible < OCR_LAYER_MIN_CHARS || invisible < OCR_LAYER_SHARE * all) return false;
  // A real OCR layer lies over the scanned image of the same words; over blank paper it mirrors nothing.
  return measured === 0 || overImage >= OCR_BACKDROP_SHARE * measured;
}

/** Mean luminance of the page under an item (perception ink, else the engine's measured bg), or null. */
function backdropLuminance(ctx: PageContext, item: PdfTextItem): number | null {
  if (ctx.input.perception && item.ink && item.ink.total > 0) return item.ink.bgLuminance;
  return fillLuminance(item.bg);
}
