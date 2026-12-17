import type { Hiddenness, Rect, Technique } from '../types';
import {
  INVISIBLE_MODES,
  isOcHidden,
  nonSpaceLength,
  type PageContext,
  TRANSPARENT_ALPHA,
  type Verdict,
} from './runs';
import type { TextOp } from './types';

/** Recorded op bboxes are clamped to the page; touching an edge means "continues beyond it". */
const EDGE_PT = 0.5;
/** Leftover characters of a partly matched op worth reporting. */
const MIN_LEFTOVER_CHARS = 3;

/** Text that only the operator list carries, with why a reader cannot see it and where to show it. */
export interface OpsOnlyText {
  op: TextOp;
  /** Index of op in the page's ops. */
  index: number;
  text: string;
  verdict: Verdict;
  /** Display rect in page space (pulled inside the page for text beyond an edge), or null when unknown. */
  rect: Rect | null;
}

function touchesEdge(r: Rect, w: number, h: number): boolean {
  return r.x <= EDGE_PT || r.y <= EDGE_PT || r.x + r.w >= w - EDGE_PT || r.y + r.h >= h - EDGE_PT;
}

/** Off-page text is drawn against the edge it left through, with an estimated width, so it can be shown. */
function displayRect(op: TextOp, text: string, w: number, h: number): Rect | null {
  const r = op.rect;
  if (!r || !touchesEdge(r, w, h)) return r;
  const size = op.fontSizePt > 0 ? op.fontSizePt : Math.max(r.h, 8);
  const dw = Math.min(w * 0.6, Math.max(r.w, Array.from(text).length * size * 0.5));
  const dh = Math.min(h, Math.max(r.h, size * 1.1));
  const x = r.x <= EDGE_PT ? 0 : r.x + r.w >= w - EDGE_PT ? w - dw : r.x;
  const y = r.y <= EDGE_PT ? 0 : r.y + r.h >= h - EDGE_PT ? h - dh : r.y;
  return { x, y, w: dw, h: dh };
}

/**
 * Ops (or the tail of an op) that no text item took. pdf.js drops glyphs outside the page from its text content,
 * so these are mostly off-page text; invisible-mode, transparent, tiny and hidden-layer ops are named as such.
 * An unmatched op painted well inside the page is a matching miss, not hidden text, and is skipped.
 */
export function opsOnlyTexts(ctx: PageContext): OpsOnlyText[] {
  const { input, settings, align } = ctx;
  const { widthPt: w, heightPt: h } = input;
  const out: OpsOnlyText[] = [];
  input.ops.forEach((op, k) => {
    const whole = align.unmatched[k] === true;
    const atEdge = !!op.rect && touchesEdge(op.rect, w, h);
    const text = whole ? op.text : atEdge ? (align.leftover[k] ?? '') : '';
    if (nonSpaceLength(text) < (whole ? 1 : MIN_LEFTOVER_CHARS)) return;
    const v = (technique: Technique, hiddenness: Hiddenness): Verdict => ({
      technique,
      hiddenness,
      op,
      partial: !whole,
    });
    let verdict: Verdict | null = null;
    if (isOcHidden(ctx, op.ocId)) verdict = v('hidden-layer', 'certain');
    else if (INVISIBLE_MODES.has(op.renderMode)) verdict = v('render-invisible', 'certain');
    else if (op.alpha <= TRANSPARENT_ALPHA) verdict = v('transparent', 'certain');
    else if (op.fontSizePt < settings.minFontPt) verdict = v('tiny-font', 'likely');
    else if (!whole) verdict = v('off-page', 'likely');
    else if (!op.rect || atEdge) verdict = v('off-page', 'certain');
    if (verdict) out.push({ op, index: k, text, verdict, rect: displayRect(op, text, w, h) });
  });
  return out;
}

/** Consecutive ops-only texts with the same cause belong to one finding. */
export function groupOpsOnly(texts: readonly OpsOnlyText[]): OpsOnlyText[][] {
  const groups: OpsOnlyText[][] = [];
  for (const t of texts) {
    const last = groups[groups.length - 1];
    const head = last?.[0];
    if (
      last &&
      head &&
      head.verdict.technique === t.verdict.technique &&
      head.verdict.hiddenness === t.verdict.hiddenness
    ) {
      last.push(t);
    } else {
      groups.push([t]);
    }
  }
  return groups;
}
