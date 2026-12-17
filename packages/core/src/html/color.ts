import { contrastRatio, relativeLuminance } from '../pdf/ink';

/** sRGB colour with 0..255 channels and 0..1 alpha. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

const TOKEN = /rgba?\([^()]*\)|color\(\s*srgb\s[^()]*\)|#[0-9a-f]{3,8}\b|\btransparent\b/gi;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** A number or percentage; `unit` is what 100% maps to. 'none' counts as 0 (CSS Color 4). */
function component(raw: string | undefined, unit: number): number | null {
  if (raw === undefined) return null;
  if (raw === 'none') return 0;
  const pct = raw.endsWith('%');
  const n = Number.parseFloat(pct ? raw.slice(0, -1) : raw);
  if (!Number.isFinite(n)) return null;
  return pct ? (n / 100) * unit : n;
}

function fromParts(parts: string[], unit: number): Rgba | null {
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [r, g, b] = parts.slice(0, 3).map((p) => component(p, unit));
  const a = parts.length === 4 ? component(parts[3], 1) : 1;
  if (r == null || g == null || b == null || a == null) return null;
  const k = 255 / unit;
  return {
    r: clamp(r * k, 0, 255),
    g: clamp(g * k, 0, 255),
    b: clamp(b * k, 0, 255),
    a: clamp(a, 0, 1),
  };
}

function fromHex(hex: string): Rgba | null {
  const d = hex.slice(1);
  if (![3, 4, 6, 8].includes(d.length)) return null;
  const full = d.length <= 4 ? Array.from(d, (c) => c + c).join('') : d;
  const byte = (i: number) => Number.parseInt(full.slice(i, i + 2), 16);
  return { r: byte(0), g: byte(2), b: byte(4), a: full.length === 8 ? byte(6) / 255 : 1 };
}

/**
 * Parses one computed-style colour: rgb()/rgba() (legacy comma or modern space syntax), color(srgb …),
 * hex and 'transparent'. Other colour spaces return null (the web engine normalises them to rgb first).
 */
export function parseCssColor(input: string): Rgba | null {
  const s = input.trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (s.startsWith('#')) return fromHex(s);
  const fn = /^(rgba?|color)\(([^()]*)\)$/.exec(s);
  if (!fn?.[2]) return null;
  if (fn[1] === 'color') {
    const [space, ...rest] = fn[2].trim().split(/[\s/]+/);
    return space === 'srgb' ? fromParts(rest, 1) : null;
  }
  return fromParts(fn[2].trim().split(/\s*[,/]\s*|\s+/), 255);
}

/** Every colour token in a string (a plain colour or a list such as a gradient's stops). */
export function parseCssColors(input: string): Rgba[] {
  const out: Rgba[] = [];
  for (const m of input.matchAll(TOKEN)) {
    const c = parseCssColor(m[0]);
    if (c) out.push(c);
  }
  return out;
}

/** Source-over compositing of fg onto an opaque bg. */
export function compositeOver(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

/** WCAG contrast ratio of two opaque colours (>= 1). */
export function colorContrast(a: Rgba, b: Rgba): number {
  return contrastRatio(relativeLuminance(a.r, a.g, a.b), relativeLuminance(b.r, b.g, b.b));
}
