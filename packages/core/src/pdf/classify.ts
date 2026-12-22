import { append } from '../append';
import { matchPhrases } from '../phrases';
import { rate } from '../severity';
import type {
  AiTextSegment,
  Evidence,
  Finding,
  FindingNote,
  PageTextItem,
  PhraseHit,
  Rect,
  Settings,
} from '../types';
import { scanUnicode } from '../unicode';
import { scanOpsUnicode } from './invisible';
import { alignItemsToOps } from './match';
import { groupOpsOnly, opsOnlyTexts } from './opsonly';
import {
  classifyItems,
  isOcrLayerPage,
  nonSpaceLength,
  type PageContext,
  pageContext,
  type Run,
  type Verdict,
} from './runs';
import type { InkStats, PdfPageInput, TextOp } from './types';

export interface PdfPageAnalysis {
  findings: Finding[];
  aiText: AiTextSegment[];
  /** Positioned items for the X-ray view (hidden flag + finding ids). */
  items: PageTextItem[];
  bodyFontMedianPt: number;
  /** A scanned page whose invisible text mirrors the image (isOcrLayerPage). */
  ocrLayer: boolean;
}

/** Hidden text overlapping this share of its area with visible text gets 'overlaps-visible-text'. */
const OVERLAP_SHARE = 0.3;

type Piece = { kind: 'run'; run: Run } | { kind: 'sep'; text: string };

interface Group {
  runs: Run[];
  text: string;
  verdict: Verdict;
  hits: PhraseHit[];
}

const round = (v: number, digits = 2): number => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

function roundRect(r: Rect): Rect {
  return { x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h) };
}

function unionRect(rects: readonly Rect[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return Number.isFinite(x0)
    ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
    : { x: 0, y: 0, w: 0, h: 0 };
}

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function operatorEvidence(op: TextOp): Evidence {
  const metrics: Evidence['metrics'] = {
    alpha: round(op.alpha, 3),
    renderMode: op.renderMode,
    fontSizePt: round(op.fontSizePt),
  };
  if (op.fill) metrics.fill = op.fill;
  if (op.hScale !== undefined) metrics.hScale = round(op.hScale, 3);
  if (op.blendMode) metrics.blendMode = op.blendMode;
  if (op.softMask) metrics.softMask = true;
  return { method: 'operator-state', metrics };
}

/** Runs in content order, with whitespace-only items and line ends as separators. */
function contentSequence(ctx: PageContext, runs: readonly Run[][]): Piece[] {
  const sequence: Piece[] = [];
  ctx.input.items.forEach((item, i) => {
    const itemRuns = runs[i] ?? [];
    if (itemRuns.length === 0) {
      const text = item.str + (item.eol ? '\n' : '');
      if (text) sequence.push({ kind: 'sep', text });
      return;
    }
    for (const run of itemRuns) sequence.push({ kind: 'run', run });
    if (item.eol) sequence.push({ kind: 'sep', text: '\n' });
  });
  return sequence;
}

/** Consecutive hidden runs with the same cause become one group (a hidden paragraph is one finding). */
function groupHiddenRuns(sequence: readonly Piece[]): Omit<Group, 'hits'>[] {
  const groups: Omit<Group, 'hits'>[] = [];
  let open: Omit<Group, 'hits'> | undefined;
  let pendingSep = '';
  for (const piece of sequence) {
    if (piece.kind === 'sep') {
      if (open) pendingSep += piece.text;
      continue;
    }
    const { run } = piece;
    const verdict = run.verdict;
    if (
      verdict &&
      open &&
      !verdict.partial &&
      !open.verdict.partial &&
      open.verdict.technique === verdict.technique &&
      open.verdict.hiddenness === verdict.hiddenness
    ) {
      open.runs.push(run);
      open.text += pendingSep + run.text;
      pendingSep = '';
      continue;
    }
    if (open) groups.push(open);
    open = verdict ? { runs: [run], text: run.text, verdict } : undefined;
    pendingSep = '';
  }
  if (open) groups.push(open);
  return groups;
}

/**
 * Phrase hits per group. On an OCR page the invisible text layer mirrors the scanned image, so it is reported
 * only when it reads as an instruction, and then only as 'possible'; otherwise its runs become visible.
 */
function reportableGroups(ocrLayer: boolean, groups: Omit<Group, 'hits'>[]): Group[] {
  const out: Group[] = [];
  for (const group of groups) {
    const hits = matchPhrases(group.text);
    if (ocrLayer && group.verdict.technique === 'render-invisible') {
      if (hits.length === 0) {
        for (const r of group.runs) r.verdict = null;
        continue;
      }
      group.verdict = { ...group.verdict, hiddenness: 'possible' };
    }
    out.push({ ...group, hits });
  }
  return out;
}

function makeFinding(
  id: string,
  verdict: Verdict,
  text: string,
  hits: PhraseHit[],
  location: Finding['location'],
  evidence: Evidence[],
  extraNotes: readonly FindingNote[],
): Finding {
  const rating = rate({
    technique: verdict.technique,
    hiddenness: verdict.hiddenness,
    phraseHits: hits,
    textLength: nonSpaceLength(text),
  });
  const notes = new Set<FindingNote>(extraNotes);
  if (verdict.partial) notes.add('partial');
  for (const n of rating.notes) notes.add(n);
  return {
    id,
    technique: verdict.technique,
    severity: rating.severity,
    hiddenness: verdict.hiddenness,
    score: rating.score,
    location,
    text,
    evidence,
    phraseHits: hits,
    notes: [...notes],
  };
}

function groupFinding(
  ctx: PageContext,
  group: Group,
  id: string,
  bodyMedianPt: number,
  visibleRects: readonly Rect[],
): Finding {
  const { input } = ctx;
  const { verdict, runs } = group;
  const rect = unionRect(runs.map((r) => r.rect));
  const firstItem = runs[0] ? input.items[runs[0].item] : undefined;
  const evidence: Evidence[] = [];
  const inkRuns = runs.filter((r) => r.inkRatio !== null);
  if (input.perception && inkRuns.length > 0) {
    const inks = runs.map((r) => input.items[r.item]?.ink).filter((x): x is InkStats => !!x);
    evidence.push({
      method: 'diff-render',
      metrics: {
        inkRatio: round(
          inkRuns.reduce((max, r) => Math.max(max, r.inkRatio ?? 0), 0),
          4,
        ),
        maxContrast: round(inks.reduce((max, k) => Math.max(max, k.maxContrast), 1)),
        bgColor: inks[0]?.bgColor ?? '#ffffff',
      },
    });
  }
  if (verdict.op) evidence.push(operatorEvidence(verdict.op));
  evidence.push({
    method: 'geometry',
    metrics: {
      fontSizePt: round(firstItem?.fontSizePt ?? 0),
      bodyMedianPt,
      x: round(rect.x),
      y: round(rect.y),
      pageW: round(input.widthPt),
      pageH: round(input.heightPt),
    },
  });
  const notes: FindingNote[] = [];
  if (!input.perception) notes.push('beyond-perception-limit');
  const overlaps = runs.some((r) => {
    const area = r.rect.w * r.rect.h;
    if (area <= 0) return false;
    let shared = 0;
    for (const v of visibleRects) shared += overlapArea(r.rect, v);
    return shared >= OVERLAP_SHARE * area;
  });
  if (overlaps) notes.push('overlaps-visible-text');
  const location = { page: input.page, rect: roundRect(rect), part: 'body' };
  return makeFinding(id, verdict, group.text, group.hits, location, evidence, notes);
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
 *
 * Refinements over the rules above: ink that exists but never exceeds minContrast is low-contrast (likely;
 * 'possible' for watermark-sized text); the cause of a no-ink run also distinguishes tiny-font and no-ink
 * (nothing painted at all); a partially hidden item is split into visible and hidden runs, and a run that
 * comes from its own op (pdf.js merged it into a visible line) is classified by that op's state; consecutive
 * hidden items with the same cause form one finding; on a scanned page whose text layer is render mode 3
 * (OCR), that layer is reported only when it reads as an instruction (hiddenness 'possible'); without
 * perception the fill is compared with item.bg (the rendered page under the text) when the engine measured it,
 * so white headings on dark bands are not reported; low contrast at watermark size is 'possible'. Unicode
 * smuggling is scanned on the op text (pdf.js drops tag characters and zero-width runs from its items) and the
 * dropped characters are put back into the AI text as hidden segments.
 */
export function analyzePdfPage(
  input: PdfPageInput,
  settings: Settings,
  idFactory: () => string,
): PdfPageAnalysis {
  const ctx = pageContext(input, settings);
  const { page, ops } = input;
  const { runs, bodyMedianPt } = classifyItems(ctx);
  const sequence = contentSequence(ctx, runs);
  const ocrLayer = isOcrLayerPage(ctx);
  const groups = reportableGroups(ocrLayer, groupHiddenRuns(sequence));
  const opsOnly = groupOpsOnly(opsOnlyTexts(ctx));

  const visibleRects = runs.flat().flatMap((r) => (r.verdict ? [] : [r.rect]));
  const findings: Finding[] = [];
  const runFinding = new Map<Run, string>();
  for (const group of groups) {
    const finding = groupFinding(ctx, group, idFactory(), bodyMedianPt, visibleRects);
    findings.push(finding);
    for (const r of group.runs) runFinding.set(r, finding.id);
  }

  // Unicode smuggling: the op stream, plus items that no op explains.
  const opItems: number[][] = ops.map(() => []);
  ctx.align.pieces.forEach((pieces, i) => {
    for (const p of pieces) {
      const list = opItems[p.op];
      if (list && list[list.length - 1] !== i) list.push(i);
    }
  });
  const opsOnlyRects = new Map<number, Rect>();
  for (const m of opsOnly.flat()) if (m.rect) opsOnlyRects.set(m.index, m.rect);
  const rectOfOp = (k: number): Rect | null => {
    const r = opsOnlyRects.get(k) ?? ops[k]?.rect ?? input.items[opItems[k]?.at(-1) ?? -1]?.rect;
    return r ? roundRect(r) : null;
  };
  const unicode = scanOpsUnicode(ctx, idFactory, rectOfOp, opItems);
  append(findings, unicode.findings);
  const unicodeIds = input.items.map((item, i) => {
    const pieces = ctx.align.pieces[i] ?? [];
    if (pieces.length > 0)
      return [...new Set(pieces.flatMap((p) => unicode.idsByOp.get(p.op) ?? []))];
    if (!item.str) return [];
    const found = scanUnicode(item.str, {
      idFactory,
      page,
      rect: roundRect(item.rect),
      part: 'body',
    });
    append(findings, found);
    return found.map((f) => f.id);
  });
  // Invisible characters pdf.js dropped from an item are put back after the item's last run.
  const tails = new Map<number, { text: string; ids: string[] }[]>();
  unicode.dropped.forEach((text, k) => {
    const last = opItems[k]?.at(-1);
    if (last === undefined) return;
    tails.set(last, [...(tails.get(last) ?? []), { text, ids: unicode.idsByOp.get(k) ?? [] }]);
  });

  const items: PageTextItem[] = [];
  const aiText: AiTextSegment[] = [];
  const emit = (text: string, hidden: boolean, findingIds: string[]) => {
    const prev = aiText[aiText.length - 1];
    if (prev && prev.hidden === hidden && prev.findingIds.join(' ') === findingIds.join(' ')) {
      prev.text += text;
      return;
    }
    aiText.push({ text, hidden, findingIds, page, part: 'body' });
  };
  for (const piece of sequence) {
    if (piece.kind === 'sep') {
      const prev = aiText[aiText.length - 1];
      if (prev) prev.text += piece.text;
      else emit(piece.text, false, []);
      continue;
    }
    const { run } = piece;
    const groupId = runFinding.get(run);
    const ids = [...(groupId ? [groupId] : []), ...(unicodeIds[run.item] ?? [])];
    const hidden = run.verdict !== null;
    items.push({ str: run.text, rect: roundRect(run.rect), hidden, findingIds: ids });
    emit(run.text, hidden, ids);
    if (runs[run.item]?.at(-1) === run) {
      for (const tail of tails.get(run.item) ?? []) emit(tail.text, true, tail.ids);
    }
  }

  for (const members of opsOnly) {
    const head = members[0];
    if (!head) continue;
    const text = members
      .map((m) => m.text)
      .reduce(
        (acc, t) => (acc && !/\s$/u.test(acc) && !/^\s/u.test(t) ? `${acc} ${t}` : acc + t),
        '',
      );
    const known = members.flatMap((m) => (m.rect ? [m.rect] : []));
    const rect = known.length > 0 ? roundRect(unionRect(known)) : null;
    const geometry: Evidence['metrics'] = {
      fontSizePt: round(head.op.fontSizePt),
      bodyMedianPt,
      pageW: round(input.widthPt),
      pageH: round(input.heightPt),
    };
    if (rect) {
      geometry.x = rect.x;
      geometry.y = rect.y;
    }
    const finding = makeFinding(
      idFactory(),
      head.verdict,
      text,
      matchPhrases(text),
      rect ? { page, rect, part: 'body' } : { page, part: 'body' },
      [operatorEvidence(head.op), { method: 'geometry', metrics: geometry }],
      input.perception ? [] : ['beyond-perception-limit'],
    );
    findings.push(finding);
    const ids = [
      ...new Set([finding.id, ...members.flatMap((m) => unicode.idsByOp.get(m.index) ?? [])]),
    ];
    for (const m of members) {
      if (m.rect)
        items.push({ str: m.text, rect: roundRect(m.rect), hidden: true, findingIds: ids });
    }
    const prev = aiText[aiText.length - 1];
    if (prev && !/\s$/u.test(prev.text)) prev.text += '\n';
    emit(text, true, ids);
  }

  return { findings, aiText, items, bodyFontMedianPt: bodyMedianPt, ocrLayer };
}

/** Greedy in-order matching of text items to ops by normalized text containment. Returns op per item (or null). */
export function matchItemsToOps(
  items: readonly { str: string }[],
  ops: readonly TextOp[],
): (TextOp | null)[] {
  return alignItemsToOps(items, ops).first.map((k) => (k === null ? null : (ops[k] ?? null)));
}
