/** sRGB colour, channels 0..255. */
export type Rgb = readonly [number, number, number];

export const WHITE: Rgb = [255, 255, 255];
export const BLACK: Rgb = [0, 0, 0];

/** 'RRGGBB', '#RRGGBB' or '#RGB' → Rgb, else null. */
export function parseHex(value: string | undefined): Rgb | null {
  if (!value) return null;
  const v = value.trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(v)) {
    return [
      Number.parseInt(v.slice(0, 2), 16),
      Number.parseInt(v.slice(2, 4), 16),
      Number.parseInt(v.slice(4, 6), 16),
    ];
  }
  if (/^[0-9a-f]{3}$/i.test(v)) {
    return [...v].map((c) => Number.parseInt(c + c, 16)) as unknown as Rgb;
  }
  return null;
}

/** '#rrggbb' */
export function toHex(c: Rgb): string {
  return `#${c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
}

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2 relative luminance. */
function relativeLuminance(c: Rgb): number {
  return 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
}

/** WCAG 2 contrast ratio (1..21). */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** fg painted over bg with opacity alpha (0..1). */
export function blend(fg: Rgb, bg: Rgb, alpha: number): Rgb {
  const a = Math.min(1, Math.max(0, alpha));
  const mix = (f: number, b: number): number => Math.round(f * a + b * (1 - a));
  return [mix(fg[0], bg[0]), mix(fg[1], bg[1]), mix(fg[2], bg[2])];
}

function rgbToHsl(c: Rgb): [number, number, number] {
  const [r, g, b] = [c[0] / 255, c[1] / 255, c[2] / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t: number): number => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)].map((v) => Math.round(v * 255)) as unknown as Rgb;
}

/** HSL luminance transform L' = L * mod + off (DrawingML lumMod/lumOff, Word themeTint/themeShade). */
export function transformLuminance(c: Rgb, mod: number, off: number): Rgb {
  const [h, s, l] = rgbToHsl(c);
  return hslToRgb(h, s, Math.min(1, Math.max(0, l * mod + off)));
}

/** DrawingML tint: keep fraction t of the colour, the rest towards white. */
export function tint(c: Rgb, t: number): Rgb {
  return c.map((v) => Math.round(255 - (255 - v) * t)) as unknown as Rgb;
}

/** DrawingML shade: keep fraction s of the colour, the rest towards black. */
export function shade(c: Rgb, s: number): Rgb {
  return c.map((v) => Math.round(v * s)) as unknown as Rgb;
}

/** ST_HighlightColor. */
export const HIGHLIGHT_COLORS: Readonly<Record<string, Rgb>> = {
  black: [0, 0, 0],
  blue: [0, 0, 255],
  cyan: [0, 255, 255],
  green: [0, 255, 0],
  magenta: [255, 0, 255],
  red: [255, 0, 0],
  yellow: [255, 255, 0],
  white: [255, 255, 255],
  darkBlue: [0, 0, 128],
  darkCyan: [0, 128, 128],
  darkGreen: [0, 128, 0],
  darkMagenta: [128, 0, 128],
  darkRed: [128, 0, 0],
  darkYellow: [128, 128, 0],
  darkGray: [128, 128, 128],
  lightGray: [192, 192, 192],
};

/** Colour names used by VML and DrawingML prstClr that matter for contrast (lower-cased keys). */
export const NAMED_COLORS: Readonly<Record<string, Rgb>> = {
  ...Object.fromEntries(Object.entries(HIGHLIGHT_COLORS).map(([k, v]) => [k.toLowerCase(), v])),
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  silver: [192, 192, 192],
  maroon: [128, 0, 0],
  navy: [0, 0, 128],
  teal: [0, 128, 128],
  purple: [128, 0, 128],
  olive: [128, 128, 0],
  lime: [0, 255, 0],
  aqua: [0, 255, 255],
  fuchsia: [255, 0, 255],
  window: [255, 255, 255],
  windowtext: [0, 0, 0],
};
