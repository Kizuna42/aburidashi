import type { Rect } from '../types';
import { invert, type Matrix, transformPoint } from './matrix';

/** Cells per side of the grid that measures how much of an area pictures cover. */
export const GRID = 64;
/** Neighbouring tiles looked at when the cell is larger than the step, so that tiles overlap. */
const MAX_OVERLAP = 8;
/** Pictures looked at for one point, over all tiles there. A pattern that needs more counts as one picture per tile. */
const MAX_POINT_PICTURES = 256;
/** Work of one point besides its pictures, in the unit of a picture. */
const POINT_COST = 16;
/** Pictures looked at for all patterns of a document: a full page of an ordinary pattern needs about 70,000. */
const MAX_DOCUMENT_WORK = 200_000_000;

/** What may still be spent on measuring patterns; one for a whole document, so that pages do not multiply it. */
export interface TilingBudget {
  left: number;
}

export function tilingBudget(): TilingBudget {
  return { left: MAX_DOCUMENT_WORK };
}

/** The geometry of a tiling pattern, in the pattern's own space. */
export interface Tile {
  bbox: Rect;
  xStep: number;
  yStep: number;
  /** Pictures the cell draws. */
  pictures: readonly Rect[];
  /** Pattern space to the space of `area`. */
  matrix: Matrix;
}

function inside(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

/** The positions v + k * step that fall into [from, from + size]. */
function repeats(v: number, from: number, size: number, step: number): number[] {
  const s = Math.abs(step) || size;
  if (!(s > 0)) return [];
  const out: number[] = [];
  for (let p = v - Math.floor((v - from) / s) * s; p <= from + size; p += s) {
    out.push(p);
    if (out.length > MAX_OVERLAP) break;
  }
  return out;
}

/** The most positions repeats() returns. */
function overlap(size: number, step: number): number {
  const s = Math.abs(step) || size;
  return s > 0 ? Math.min(MAX_OVERLAP + 1, Math.floor(size / s) + 1) : 0;
}

/** Cells [first, end) whose centres lie in [from, from + size] along one side of the grid. */
function cellRange(from: number, size: number, start: number, side: number): [number, number] {
  const at = (v: number) => ((v - start) / side) * GRID - 0.5;
  return [Math.max(0, Math.ceil(at(from))), Math.min(GRID, Math.floor(at(from + size)) + 1)];
}

/** Whether a rect covers the centre of every cell of `area`. */
export function coversArea(r: Rect, area: Rect): boolean {
  const [x0, x1] = cellRange(r.x, r.w, area.x, area.w);
  const [y0, y1] = cellRange(r.y, r.h, area.y, area.h);
  return x0 === 0 && y0 === 0 && x1 === GRID && y1 === GRID;
}

/**
 * The parts of `painted` where the tiles put a picture, as blocks of the GRID x GRID cells of `area`. A cell counts
 * when its centre does, which is how coversShare() measures them. When the budget does not allow the measurement, all
 * of `painted` counts, so that a page is called unread rather than read.
 */
export function tiledPictures(tile: Tile, painted: Rect, area: Rect, budget: TilingBudget): Rect[] {
  const back = invert(tile.matrix);
  if (!back || tile.pictures.length === 0) return [];
  const { bbox } = tile;
  const [col0, col1] = cellRange(painted.x, painted.w, area.x, area.w);
  const [row0, row1] = cellRange(painted.y, painted.h, area.y, area.h);
  if (col0 >= col1 || row0 >= row1) return [];
  const tiles = overlap(bbox.w, tile.xStep) * overlap(bbox.h, tile.yStep);
  const pictures = tiles * tile.pictures.length > MAX_POINT_PICTURES ? [bbox] : tile.pictures;
  const cost = (col1 - col0) * (row1 - row0) * (POINT_COST + tiles * pictures.length);
  if (cost > budget.left) return [painted];
  budget.left -= cost;
  const w = area.w / GRID;
  const h = area.h / GRID;
  const covered = (x: number, y: number): boolean => {
    const [px, py] = transformPoint(back, x, y);
    const xs = repeats(px, bbox.x, bbox.w, tile.xStep);
    const ys = repeats(py, bbox.y, bbox.h, tile.yStep);
    return xs.some((tx) => ys.some((ty) => pictures.some((r) => inside(r, tx, ty))));
  };
  const out: Rect[] = [];
  /** Blocks that reach down to the row above, by their first and last column. */
  let above = new Map<string, Rect>();
  for (let row = row0; row < row1; row++) {
    const open = new Map<string, Rect>();
    let from = col0;
    for (let col = col0; col <= col1; col++) {
      if (col < col1 && covered(area.x + (col + 0.5) * w, area.y + (row + 0.5) * h)) continue;
      if (col > from) {
        const key = `${from}-${col}`;
        const block = above.get(key) ?? {
          x: area.x + from * w,
          y: area.y + row * h,
          w: (col - from) * w,
          h: 0,
        };
        if (block.h === 0) out.push(block);
        block.h = area.y + (row + 1) * h - block.y;
        open.set(key, block);
      }
      from = col + 1;
    }
    above = open;
  }
  return out;
}
