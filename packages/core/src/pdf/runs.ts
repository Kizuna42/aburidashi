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
  const { minFontPt, minContrast } = ctx.settings;
  if (!op) return sizePt < minFontPt ? 'tiny-font' : 'no-ink';
  if (INVISIBLE_MODES.has(op.renderMode)) return 'render-invisible';
  if (op.alpha <= TRANSPARENT_ALPHA) return 'transparent';
  if (sizePt < minFontPt) return 'tiny-font';
  const fl = FILL_MODES.has(op.renderMode) ? fillLuminance(op.fill) : null;
  if (fl !== null) {
    const c = contrastRatio(fl, ink.bgLuminance);
    if (c < SAME_COLOR_CONTRAST) return 'same-color';
    if (c < minContrast) return 'low-contrast';
  }
  return op.rect === null ? 'no-ink' : 'covered';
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
  const fl = FILL_MODES.has(op.renderMode) ? fillLuminance(op.fill) : null;
  if (fl !== null) {
    const c = contrastRatio(fl, fillLuminance(bg) ?? 1);
    if (c < SAME_COLOR_CONTRAST) return v('same-color', 'likely');
    if (c < ctx.settings.minContrast) return v('low-contrast', 'likely');
  }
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
  const ink = input.perception ? item.ink : null;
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
    if (!(size < minFontPt || (size < TINY_ABS_PT && size < TINY_REL * bodyMedianPt))) return;
    const op = mainOp(ctx, ctx.align.pieces[i] ?? []);
    for (const r of itemRuns) {
      r.verdict ??= { technique: 'tiny-font', hiddenness: 'likely', op, partial: false };
    }
  });
  return { runs, bodyMedianPt };
}

/** A scanned page with an OCR text layer: most of its text is drawn in an invisible render mode. */
export function isOcrLayerPage(ctx: PageContext): boolean {
  let all = 0;
  let invisible = 0;
  ctx.input.items.forEach((item, i) => {
    const pieces = ctx.align.pieces[i] ?? [];
    if (pieces.length === 0) {
      all += nonSpaceLength(item.str);
      return;
    }
    const chars = Array.from(item.str);
    for (const p of pieces) {
      const n = nonSpaceLength(chars.slice(p.start, p.end).join(''));
      all += n;
      if (INVISIBLE_MODES.has(ctx.input.ops[p.op]?.renderMode ?? 0)) invisible += n;
    }
  });
  return invisible >= OCR_LAYER_MIN_CHARS && invisible >= OCR_LAYER_SHARE * all;
}
