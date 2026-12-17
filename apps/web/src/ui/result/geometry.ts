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
  /** Redrawn away from its own rect (off the page, or clipped at its edge): placed where there is room. */
  pulled: boolean;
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
    return {
      x: r.x,
      top: r.y,
      size: fitted,
      length: r.w,
      exact: true,
      offPage: false,
      pulled: false,
    };
  }
  const size = pulled ? Math.min(Math.max(fitted, opts.minPt), opts.maxOffPagePt) : opts.minPt;
  const natural = estimateEm(text) * size;
  // A sliver of a page (1 pt wide) has no room for the usual margin; never let the room go negative,
  // or the SVG gets a negative width / textLength.
  const margin = Math.min(MARGIN, pageW / 4);
  const room = Math.max(pageW - margin * 2, 0);
  const width = Math.min(natural, room);
  const x = Math.max(margin, Math.min(r.x, pageW - margin - width));
  const top = Math.max(0, Math.min(r.y, pageH - size * 1.2));
  return {
    x,
    top,
    size,
    length: natural > room ? room : undefined,
    exact: false,
    offPage: r.offPage,
    pulled,
  };
}

/** The rect a redrawn run occupies on the page, including the highlight drawn behind it. */
export function runBounds(l: RunLayout, text: string): Rect {
  const width = l.length ?? estimateEm(text) * l.size;
  // The font's ascent and descent reach past the highlight; the bounds hold the whole glyph box.
  return { x: l.x - 1.5, y: l.top - l.size * 0.2, w: width + 3, h: l.size * 1.5 };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** A text run of a page, with its text already reduced to what is drawn (no invisible characters). */
export interface PageRun {
  text: string;
  rect: Rect;
  hidden: boolean;
}

/**
 * Layouts of a page's hidden runs (by index into runs). Off-page runs are pulled onto the page; each is then
 * moved up or down to the nearest band where it covers no other text and no other note, so a pulled-in
 * "Score: 10/10" never sits on a heading. When no band is free it stays where layoutRun put it.
 */
export function layoutHiddenRuns(
  runs: readonly PageRun[],
  pageW: number,
  pageH: number,
  opts: RunLayoutOptions,
): Map<number, RunLayout> {
  const out = new Map<number, RunLayout>();
  const obstacles: Rect[] = [];
  const pulled: number[] = [];
  runs.forEach((run, i) => {
    if (!run.text) return;
    if (!run.hidden) {
      obstacles.push(glyphBox(clampRect(run.rect, pageW, pageH)));
      return;
    }
    const l = layoutRun(run.text, run.rect, pageW, pageH, opts);
    out.set(i, l);
    if (l.pulled) pulled.push(i);
    else obstacles.push(l.exact ? clampRect(run.rect, pageW, pageH) : runBounds(l, run.text));
  });
  for (const i of pulled) {
    const l = out.get(i) as RunLayout;
    const text = (runs[i] as PageRun).text;
    const placed = clearOf(l, text, obstacles, pageH);
    out.set(i, placed);
    obstacles.push(runBounds(placed, text));
  }
  return out;
}

/** A text item's rect is its em box; ascenders, descenders and ruby reach a little past it. */
function glyphBox(r: Rect): Rect {
  return { x: r.x - 1, y: r.y - r.h * 0.2, w: r.w + 2, h: r.h * 1.4 };
}

/** Room right of a note for its box frame and the severity pin (pt; the pin itself is CSS-sized). */
const PIN_ROOM_PT = 14;

/** The nearest top (searching both ways in half-line steps) where the run's bounds meet no obstacle. */
function clearOf(l: RunLayout, text: string, obstacles: readonly Rect[], pageH: number): RunLayout {
  const lowest = Math.max(0, pageH - l.size * 1.2);
  const step = Math.max(l.size * 0.5, 0.5);
  const free = (top: number) => {
    const b = runBounds({ ...l, top }, text);
    const room = { ...b, w: b.w + PIN_ROOM_PT };
    return !obstacles.some((o) => overlaps(room, o));
  };
  if (free(l.top)) return l;
  const limit = Math.min(Math.ceil(pageH / step), 2000);
  for (let k = 1; k <= limit; k++) {
    for (const top of [l.top + k * step, l.top - k * step]) {
      if (top >= 0 && top <= lowest && free(top)) return { ...l, top };
    }
  }
  return l;
}

/** The smallest rect holding both. */
export function unionRect(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

/** Fraction of the page as a CSS percentage string. */
export function pct(value: number, total: number): string {
  return `${((value / total) * 100).toFixed(3)}%`;
}
