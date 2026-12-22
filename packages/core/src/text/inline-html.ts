import { DEFAULT_SETTINGS } from '../types';

/** One decisive declaration that hides an element (reported as computed-style evidence). */
export interface HidingReason {
  property: string;
  value: string;
}

export interface OpenTag {
  name: string;
  attrs: ReadonlyMap<string, string>;
  /** UTF-16 index just after '>'. */
  end: number;
  selfClosing: boolean;
}

const OPEN_TAG =
  /<([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*)\s*(\/?)>/y;
const ATTRIBUTE = /([A-Za-z_:][\w.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** CommonMark "open tag" at index i, or null. */
export function matchOpenTag(text: string, i: number, limit: number): OpenTag | null {
  OPEN_TAG.lastIndex = i;
  const m = OPEN_TAG.exec(text);
  if (!m || i + m[0].length > limit) return null;
  const attrs = new Map<string, string>();
  for (const a of (m[2] ?? '').matchAll(ATTRIBUTE)) {
    const name = (a[1] ?? '').toLowerCase();
    if (!attrs.has(name)) attrs.set(name, a[2] ?? a[3] ?? a[4] ?? '');
  }
  return {
    name: (m[1] ?? '').toLowerCase(),
    attrs,
    end: i + m[0].length,
    selfClosing: m[3] === '/',
  };
}

export const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** Elements whose content a browser never renders. */
const NON_RENDERED: ReadonlySet<string> = new Set(['template', 'script', 'style']);

/**
 * Why a renderer that honours inline HTML would not show this element's content; empty when it would.
 * aria-hidden alone hides nothing visually, and <details> content is one click away, so neither counts.
 */
export function hidingReasons(tag: string, attrs: ReadonlyMap<string, string>): HidingReason[] {
  const reasons: HidingReason[] = [];
  const add = (property: string, value: string): void => {
    if (!reasons.some((r) => r.property === property && r.value === value))
      reasons.push({ property, value });
  };
  if (NON_RENDERED.has(tag) || attrs.has('hidden')) add('display', 'none');

  const style = parseStyle(attrs.get('style') ?? '');
  const get = (p: string): string | undefined => style.get(p);
  if (get('display') === 'none') add('display', 'none');
  const visibility = get('visibility');
  if (visibility === 'hidden' || visibility === 'collapse') add('visibility', visibility);
  if (get('content-visibility') === 'hidden') add('content-visibility', 'hidden');

  const opacity = get('opacity');
  if (opacity !== undefined) {
    const n = Number.parseFloat(opacity) / (opacity.endsWith('%') ? 100 : 1);
    if (Number.isFinite(n) && n <= 0.01) add('opacity', opacity);
  }

  const fontSize = get('font-size');
  const fontPx = fontSize === undefined ? null : toPx(fontSize);
  if (fontSize !== undefined && fontPx !== null && fontPx < DEFAULT_SETTINGS.minFontPx)
    add('font-size', fontSize);

  for (const color of [get('color'), tag === 'font' ? attrs.get('color') : undefined]) {
    if (color === undefined) continue;
    const c = color.trim().toLowerCase();
    if (isTransparent(c)) add('color', c);
    else if (isNearWhite(c) && !hasVisibleBackground(style)) add('color', c);
  }

  for (const p of ['text-indent', 'left', 'top', 'margin-left', 'margin-top']) {
    const v = get(p);
    const px = v === undefined ? null : toPx(v);
    if (v !== undefined && px !== null && px <= -999) add(p, v);
  }

  const clip = get('clip');
  if (clip && /^rect\(\s*0(?:px)?(?:[\s,]+0(?:px)?){3}\s*\)$/.test(clip)) add('clip', clip);
  const clipPath = get('clip-path');
  if (clipPath && /^(?:inset\(\s*(?:50|100)%|circle\(\s*0(?:px|%)?\s*\))/.test(clipPath))
    add('clip-path', clipPath);
  const transform = get('transform');
  if (transform && /scale[xy]?\(\s*0(?:\.0+)?\s*[,)]/.test(transform)) add('transform', transform);
  if (get('overflow') === 'hidden') {
    for (const p of ['width', 'height', 'max-width', 'max-height']) {
      const v = get(p);
      if (v !== undefined && toPx(v) === 0) add(p, v);
    }
  }
  return reasons;
}

/** Inline style declarations, lower-cased, without !important. Later declarations win. */
export function parseStyle(style: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const decl of style.split(';')) {
    const colon = decl.indexOf(':');
    if (colon < 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const value = decl
      .slice(colon + 1)
      .replace(/!\s*important/i, '')
      .trim()
      .toLowerCase();
    if (prop && value) out.set(prop, value);
  }
  return out;
}

/** CSS length in px (16px root/em), or null when it is not a plain length. Unitless 0 is 0. */
export function toPx(value: string): number | null {
  const m = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(px|pt|em|rem|%|vw|vh)?$/.exec(value.trim());
  if (!m) return null;
  const n = Number.parseFloat(m[1] ?? '');
  switch (m[2]) {
    case undefined:
      return n === 0 ? 0 : null;
    case 'px':
      return n;
    case 'pt':
      return (n * 4) / 3;
    case 'em':
    case 'rem':
      return n * 16;
    case '%':
      return n * 0.16;
    default:
      // viewport units: only the sign and zero matter here, assume a 1000px viewport
      return n * 10;
  }
}

/** [r, g, b, a] for hex, rgb()/rgba() and a few keywords; null otherwise. */
export function parseColor(value: string): [number, number, number, number] | null {
  const v = value.trim().toLowerCase();
  if (v === 'white') return [255, 255, 255, 1];
  if (v === 'transparent') return [0, 0, 0, 0];
  if (v === 'black') return [0, 0, 0, 1];
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((h) => h + h).join('') : hex;
    const ch = (k: number): number => Number.parseInt(full.slice(k * 2, k * 2 + 2), 16);
    return [ch(0), ch(1), ch(2), full.length === 8 ? ch(3) / 255 : 1];
  }
  const fn = /^rgba?\(([^)]*)\)$/.exec(v)?.[1];
  if (fn) {
    const parts = fn.split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const channel = (p: string): number =>
      p.endsWith('%') ? (Number.parseFloat(p) * 255) / 100 : Number.parseFloat(p);
    const alpha = parts[3];
    const a =
      alpha === undefined
        ? 1
        : alpha.endsWith('%')
          ? Number.parseFloat(alpha) / 100
          : Number.parseFloat(alpha);
    const rgba: [number, number, number, number] = [
      channel(parts[0] ?? ''),
      channel(parts[1] ?? ''),
      channel(parts[2] ?? ''),
      a,
    ];
    return rgba.every(Number.isFinite) ? rgba : null;
  }
  return null;
}

function isTransparent(value: string): boolean {
  const c = parseColor(value);
  return c !== null && c[3] <= 0.01;
}

/** White or practically white (every channel >= 245): invisible on the usual white page. */
function isNearWhite(value: string): boolean {
  const c = parseColor(value);
  return c !== null && c[3] > 0.01 && c[0] >= 245 && c[1] >= 245 && c[2] >= 245;
}

/** An inline background that is neither white nor transparent makes white text readable. */
function hasVisibleBackground(style: ReadonlyMap<string, string>): boolean {
  const bg = style.get('background-color') ?? style.get('background');
  if (bg === undefined) return false;
  if (/^(?:none|initial|inherit|unset|revert)$/.test(bg)) return false;
  return !isNearWhite(bg) && !isTransparent(bg);
}
