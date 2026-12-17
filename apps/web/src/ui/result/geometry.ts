import type { Rect } from '@aburidashi/core';

export interface PlacedRect extends Rect {
  /** The original rect lies (partly) outside the page and was pulled onto it. */
  offPage: boolean;
}

/** Keeps a rect on the page so off-page text can still be pointed at. */
export function clampRect(r: Rect, pageW: number, pageH: number): PlacedRect {
  const w = Math.min(Math.max(r.w, 1), pageW);
  const h = Math.min(Math.max(r.h, 1), pageH);
  const x = Math.min(Math.max(r.x, 0), pageW - w);
  const y = Math.min(Math.max(r.y, 0), pageH - h);
  const offPage = r.x < -0.5 || r.y < -0.5 || r.x + r.w > pageW + 0.5 || r.y + r.h > pageH + 0.5;
  return { x, y, w, h, offPage };
}

/** Rough advance width in em: CJK and full-width = 1, Latin ≈ 0.55. Good enough to keep labels on the page. */
export function estimateEm(text: string): number {
  let em = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 0x20) em += 0.3;
    else if (cp >= 0x2e80) em += 1;
    else em += 0.56;
  }
  return em;
}

export interface RunLayout {
  x: number;
  top: number;
  size: number;
  /** Width to force with textLength; undefined lets the run keep its natural width. */
  length: number | undefined;
  /** true when length is the run's real width on the page (overlay exactly). */
  exact: boolean;
  offPage: boolean;
}

export interface RunLayoutOptions {
  /** Runs drawn smaller than this are redrawn at this size. */
  minPt: number;
  /** Off-page runs are redrawn no larger than this. */
  maxOffPagePt: number;
  enlarge: boolean;
}

const MARGIN = 4;

/**
 * Where to redraw a text run over its page. Ordinary runs overlay their own rect exactly; tiny runs
 * are enlarged, off-page runs are pulled onto the page at a readable size, and either is shifted
 * left rather than squeezed when it would run past the right edge.
 */
export function layoutRun(
  text: string,
  rect: Rect,
  pageW: number,
  pageH: number,
  opts: RunLayoutOptions,
): RunLayout {
  const r = clampRect(rect, pageW, pageH);
  const fitted = r.h / 1.1;
  const tiny = opts.enlarge && fitted < opts.minPt;
  // A rect far narrower than its text means the run was clipped at the page edge.
  const pulled = r.offPage || estimateEm(text) * fitted > r.w * 2;
  if (!pulled && !tiny) {
    return { x: r.x, top: r.y, size: fitted, length: r.w, exact: true, offPage: false };
  }
  const size = pulled ? Math.min(Math.max(fitted, opts.minPt), opts.maxOffPagePt) : opts.minPt;
  const natural = estimateEm(text) * size;
  const room = pageW - MARGIN * 2;
  const width = Math.min(natural, room);
  const x = Math.max(MARGIN, Math.min(r.x, pageW - MARGIN - width));
  const top = Math.max(0, Math.min(r.y, pageH - size * 1.2));
  return {
    x,
    top,
    size,
    length: natural > room ? room : undefined,
    exact: false,
    offPage: r.offPage,
  };
}

/** Fraction of the page as a CSS percentage string. */
export function pct(value: number, total: number): string {
  return `${((value / total) * 100).toFixed(3)}%`;
}
