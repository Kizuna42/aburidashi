/**
 * Pure parts of the PDF engine (no pdf.js import), so Vitest can run them in Node: canvas sizing and the
 * text an annotation carries.
 */
import type { Rect } from '../types';
import { GRID } from './tiling';

/** Canvas area cap: keeps two RGBA buffers of a poster-sized page within mobile memory/canvas limits. */
export const MAX_CANVAS_PIXELS = 12_000_000;
/** Longest canvas side: browsers refuse to encode (toBlob → null) canvases past ~32k px on a side. */
export const MAX_CANVAS_SIDE = 16_384;

/** Render scale within the canvas area cap and the per-side cap (a 1 × 10,000,000 pt page fits too). */
export function scaleFor(base: { width: number; height: number }, wanted: number): number {
  const area = base.width * base.height * wanted * wanted;
  let scale =
    area > MAX_CANVAS_PIXELS ? Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height)) : wanted;
  const side = Math.max(base.width, base.height) * scale;
  if (side > MAX_CANVAS_SIDE) scale = MAX_CANVAS_SIDE / Math.max(base.width, base.height);
  return scale;
}

export interface AnnotationData {
  id?: unknown;
  subtype?: unknown;
  contentsObj?: { str?: unknown };
  titleObj?: { str?: unknown };
  richText?: unknown;
  alternativeText?: unknown;
  fieldValue?: unknown;
  defaultFieldValue?: unknown;
  textContent?: unknown;
  rect?: unknown;
}

/** Plain text of pdf.js' rich-text tree (an /RC XHTML body turned into {name, value, children} nodes). */
export function richTextString(node: unknown, depth = 0): string {
  if (!node || typeof node !== 'object' || depth > 64) return '';
  const n = node as { value?: unknown; children?: unknown; str?: unknown };
  if (typeof n.str === 'string') return n.str;
  const parts: string[] = [];
  if (typeof n.value === 'string') parts.push(n.value);
  if (Array.isArray(n.children)) {
    for (const child of n.children) parts.push(richTextString(child, depth + 1));
  }
  return parts.filter(Boolean).join(' ');
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  return [];
}

/**
 * Every text an extractor can read from an annotation dictionary, with the key it came from: /Contents,
 * /T (title), /RC (rich text), widget /TU, /V and /DV, and the text of the appearance stream as pdf.js
 * extracts it for widgets and FreeText. /Subj is not exposed by pdf.js.
 */
export function annotationTexts(a: AnnotationData): { field: string; text: string }[] {
  const subtype = typeof a.subtype === 'string' ? a.subtype : 'Annotation';
  const out: { field: string; text: string }[] = [];
  const add = (key: string | null, values: string[]) => {
    for (const text of values) {
      if (text.trim()) out.push({ field: key ? `${subtype} /${key}` : subtype, text });
    }
  };
  add(null, strings(a.contentsObj?.str));
  add('T', strings(a.titleObj?.str));
  add('RC', [richTextString(a.richText)]);
  add('TU', strings(a.alternativeText));
  if (subtype === 'Widget') {
    add('V', strings(a.fieldValue));
    add('DV', strings(a.defaultFieldValue));
  }
  const shown = strings(a.textContent).join('\n');
  add('AP', [shown]);
  return out;
}

/**
 * Text drawn by annotation appearance streams (/AP /N) in the page's operator list, per annotation id.
 * pdf.js only extracts appearance text for widgets and FreeText; a Stamp or Square can draw text too.
 */
export function appearanceTexts(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
  codes: { beginAnnotation: number; endAnnotation: number; text: ReadonlySet<number> },
): Map<string, string> {
  const out = new Map<string, string>();
  const stack: string[] = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    if (fn === codes.beginAnnotation) {
      const args = argsArray[i];
      stack.push(Array.isArray(args) && typeof args[0] === 'string' ? args[0] : '');
      continue;
    }
    if (fn === codes.endAnnotation) {
      stack.pop();
      continue;
    }
    const id = stack.at(-1);
    if (id === undefined || fn === undefined || !codes.text.has(fn)) continue;
    const args = argsArray[i];
    const glyphs = Array.isArray(args) ? args.find((x) => Array.isArray(x)) : undefined;
    if (!Array.isArray(glyphs)) continue;
    let text = '';
    for (const g of glyphs) {
      if (g && typeof g === 'object' && typeof (g as { unicode?: unknown }).unicode === 'string') {
        text += (g as { unicode: string }).unicode;
      } else if (typeof g === 'number' && g < -200 && !text.endsWith(' ')) {
        text += ' ';
      }
    }
    if (!text.trim()) continue;
    const prev = out.get(id);
    out.set(id, prev ? `${prev} ${text}` : text);
  }
  return out;
}

/** Outline nodes read at most (a hostile file can carry a huge bookmark tree). */
export const MAX_OUTLINE_TITLES = 2_000;
/** Embedded files whose body is read; later ones contribute only their name and description. */
export const MAX_ATTACHMENT_BODIES = 32;
/** Bytes of one embedded file decoded as text. */
export const MAX_ATTACHMENT_BYTES = 1_000_000;

export interface OutlineNode {
  title?: unknown;
  items?: unknown;
}

/**
 * Outline (bookmark) titles of pdf.js getOutline(), depth first, flattened; truncated tells whether the
 * tree had more than `limit` nodes (or nested deeper than 64 levels).
 */
export function outlineTitles(
  nodes: readonly OutlineNode[] | null | undefined,
  limit = MAX_OUTLINE_TITLES,
): { titles: string[]; truncated: boolean } {
  const titles: string[] = [];
  let truncated = false;
  const walk = (list: unknown, depth: number) => {
    if (!Array.isArray(list)) return;
    if (depth > 64) {
      truncated = true;
      return;
    }
    for (const node of list as OutlineNode[]) {
      if (titles.length >= limit) {
        truncated = true;
        return;
      }
      if (!node || typeof node !== 'object') continue;
      titles.push(typeof node.title === 'string' ? node.title : '');
      walk(node.items, depth + 1);
    }
  };
  walk(nodes, 0);
  return { titles: titles.filter((t) => t.trim() !== ''), truncated };
}

/** Extensions read as text even when their bytes are not valid UTF-8 (decoded leniently then). */
const TEXT_EXTENSIONS =
  /\.(?:txt|text|md|markdown|csv|tsv|json|jsonl|xml|html?|xhtml|svg|ya?ml|toml|ini|cfg|conf|log|rtf|tex|js|mjs|ts|py|sh)$/i;

/**
 * Text of an embedded file: its bytes decoded as UTF-8 when the bytes are valid UTF-8 without NUL characters,
 * or leniently when the name has a text extension (so binary files such as images are skipped). Only the
 * first MAX_ATTACHMENT_BYTES bytes are read. text is absent when the body is binary or blank.
 */
export function attachmentText(
  name: string,
  bytes: Uint8Array | null | undefined,
): { text?: string; truncated: boolean } {
  if (!bytes || bytes.length === 0) return { truncated: false };
  const textual = TEXT_EXTENSIONS.test(name);
  const truncated = bytes.length > MAX_ATTACHMENT_BYTES;
  const head = truncated ? bytes.subarray(0, MAX_ATTACHMENT_BYTES) : bytes;
  let text: string;
  try {
    // stream: true lets a cut in the middle of a multi-byte character pass.
    text = new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: truncated });
  } catch {
    if (!textual) return { truncated: false };
    text = new TextDecoder('utf-8').decode(head);
  }
  if (text.includes('\x00') && !textual) return { truncated: false };
  text = text.replace(/^\u{FEFF}/u, '');
  return text.trim() ? { text, truncated } : { truncated: false };
}

export interface CollapsibleItem {
  str: string;
  width: number;
  transform: unknown[];
  fontName: string;
  hasEOL: boolean;
}

/**
 * pdf.js hands glyphs that do not advance (Tz 0, a zero font matrix) over one item per character, all at the
 * same origin, each flagged as ending a line; a single character is too short for the hidden-run rules.
 * Consecutive zero-width items of one font at the same origin are joined back into the run they were shown
 * as (a line break between two glyphs at one point is meaningless). Other entries (marked content) are kept
 * in place.
 */
export function joinCollapsedItems<T>(items: readonly T[]): T[] {
  const out: T[] = [];
  const isText = (x: unknown): x is CollapsibleItem =>
    !!x && typeof x === 'object' && typeof (x as { str?: unknown }).str === 'string';
  for (const item of items) {
    const prev = out[out.length - 1];
    if (
      isText(item) &&
      isText(prev) &&
      item.width === 0 &&
      prev.width === 0 &&
      item.fontName === prev.fontName &&
      item.transform.length === prev.transform.length &&
      item.transform.every((v, i) => v === prev.transform[i])
    ) {
      out[out.length - 1] = { ...prev, str: prev.str + item.str, hasEOL: item.hasEOL } as T;
      continue;
    }
    out.push(item);
  }
  return out;
}

/** Share of a page that images must cover for a page without readable text to count as an image. */
export const IMAGE_PAGE_SHARE = 0.25;
/** Page lists longer than this many entries are cut. */
const MAX_LISTED_PAGES = 10;
/** Share of a page that images must cover for a page with only a few visible characters to count as a scan. */
const SCAN_PAGE_SHARE = 0.8;
/** Visible characters a scan may have around its picture: a page number, a header, the name of the scanner app. */
const SCAN_MAX_CHARS = 40;
/** Height of the top and of the bottom margin, as a share of the page. Between them only a page number is allowed. */
const SCAN_MARGIN = 1 / 8;
/** Height of the largest line of such text, as a share of the page's shorter side. The title of a slide is larger. */
const SCAN_MAX_LINE = 1 / 25;
/** A page number without its spaces: 12, -7-, iv, p.3, Page3of10, 3/10, 第3ページ, 3頁. */
const PAGE_NUMBER =
  /^[\p{Pd}()[\]|・.]*(?:page|pp?\.?|第)?(?:\p{Nd}{1,4}|[ivxlc]{1,7})(?:(?:\/|of|\p{Pd})(?:\p{Nd}{1,4}|[ivxlc]{1,7}))?(?:ページ|頁)?[\p{Pd}()[\]|・.]*$/iu;

/**
 * Whether the rects together cover at least `share` of a page. Overlaps count once: scanners cut a page into
 * strips or tiles, and a page can repeat one picture. Measured on a grid of cell centres.
 */
export function coversShare(
  rects: readonly Rect[],
  page: { width: number; height: number },
  share: number,
): boolean {
  const cells = new Uint8Array(GRID * GRID);
  const wanted = share * cells.length;
  let covered = 0;
  /** First cell whose centre is at or after a position along one side. */
  const cell = (v: number, side: number) =>
    Math.max(0, Math.min(GRID, Math.ceil((v / side) * GRID - 0.5)));
  for (const r of rects) {
    const x0 = cell(r.x, page.width);
    const x1 = cell(r.x + r.w, page.width);
    const y1 = cell(r.y + r.h, page.height);
    for (let y = cell(r.y, page.height); y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * GRID + x;
        if (cells[i]) continue;
        cells[i] = 1;
        covered++;
      }
    }
    if (covered >= wanted) return true;
  }
  return false;
}

/** Any character a person could read: not white space, a control or an invisible one. */
const READABLE = /[^\p{White_Space}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const ALL_READABLE = new RegExp(READABLE, 'gu');

/** Whether some text of the page is visible to a reader. */
export function hasVisibleText(items: readonly { str: string; hidden: boolean }[]): boolean {
  return items.some((item) => !item.hidden && READABLE.test(item.str));
}

/**
 * Whether what a reader sees on a page is mostly in pictures, which are not read: pictures cover a quarter of a page
 * without visible text, or (almost) all of a page with only a page number or a short header or footer in small type.
 * A title over a background picture is text of the page, however short it is.
 */
export function isImagePage(
  items: readonly { str: string; hidden: boolean; rect: Rect }[],
  pictures: () => readonly Rect[],
  page: { width: number; height: number },
): boolean {
  if (!hasVisibleText(items)) return coversShare(pictures(), page, IMAGE_PAGE_SHARE);
  let chars = 0;
  let body = '';
  const maxLine = SCAN_MAX_LINE * Math.min(page.width, page.height);
  for (const { str, hidden, rect } of items) {
    if (hidden) continue;
    const readable = str.match(ALL_READABLE);
    if (!readable) continue;
    if (rect.h > maxLine) return false;
    const middle = (rect.y + rect.h / 2) / page.height;
    chars += readable.length;
    if (middle > SCAN_MARGIN && middle < 1 - SCAN_MARGIN) body += readable.join('');
    if (chars > SCAN_MAX_CHARS) return false;
  }
  if (body && !PAGE_NUMBER.test(body)) return false;
  return coversShare(pictures(), page, SCAN_PAGE_SHARE);
}

/** Coverage detail of image-only pages: 'pages 2, 5, 7-90 are images with little or no text' (ascending page numbers). */
export function imagePagesDetail(pages: readonly number[]): string {
  const runs: [first: number, last: number][] = [];
  for (const p of pages) {
    const run = runs.at(-1);
    if (run && p === run[1] + 1) run[1] = p;
    else runs.push([p, p]);
  }
  const entries = runs.flatMap(([a, b]) => (b - a > 1 ? [[a, b]] : a === b ? [[a]] : [[a], [b]]));
  const shown = entries.slice(0, MAX_LISTED_PAGES);
  const last = shown.at(-1)?.at(-1) ?? 0;
  const more = pages.filter((p) => p > last).length;
  const list = shown.map((e) => e.join('-')).join(', ');
  return `pages ${list}${more > 0 ? ` and ${more} more` : ''} are images with little or no text`;
}
