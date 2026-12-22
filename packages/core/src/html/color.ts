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

/** The CSS named colours, plus the two system colours of the page itself in a light theme. */
const NAMED = new Map(
  (
    'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 ' +
    'black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 ' +
    'canvas ffffff canvastext 000000 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed ' +
    'cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b ' +
    'darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f ' +
    'darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b ' +
    'darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 ' +
    'deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 ' +
    'forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 ' +
    'green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ' +
    'ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd ' +
    'lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 ' +
    'lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa ' +
    'lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 ' +
    'lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa ' +
    'mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee ' +
    'mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa ' +
    'mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 ' +
    'orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee ' +
    'palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 ' +
    'purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 ' +
    'salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb ' +
    'slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c ' +
    'teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff ' +
    'whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32'
  )
    .match(/\S+ \S+/g)
    ?.map((pair) => pair.split(' ') as [string, string]),
);

/** A number or percentage; `unit` is what 100% maps to. 'none' counts as 0 (CSS Color 4). */
function component(raw: string | undefined, unit: number): number | null {
  if (raw === undefined) return null;
  if (raw === 'none') return 0;
  const pct = raw.endsWith('%');
  const digits = pct ? raw.slice(0, -1) : raw;
  const n = digits === '' ? Number.NaN : Number(digits);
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

/** An angle in degrees. */
function hue(raw: string | undefined): number | null {
  if (raw === 'none') return 0;
  const m = /^([-+.\de]+?)(deg|grad|rad|turn)?$/.exec(raw ?? '');
  const n = m?.[1] === undefined ? null : component(m[1], 1);
  if (n === null) return null;
  const unit = m?.[2];
  return unit === 'turn'
    ? n * 360
    : unit === 'grad'
      ? n * 0.9
      : unit === 'rad'
        ? (n * 180) / Math.PI
        : n;
}

type Triple = [number, number, number];

/** Pure hue at full saturation: the channel (0..1) at offset n of the hue circle. */
function hslChannels(h: number, s: number, l: number): Triple {
  const f = (n: number): number => {
    const k = (((n + h / 30) % 12) + 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

function transformBy(m: readonly number[], [x, y, z]: Triple): Triple {
  const row = (i: number): number => (m[i] ?? 0) * x + (m[i + 1] ?? 0) * y + (m[i + 2] ?? 0) * z;
  return [row(0), row(3), row(6)];
}

/** Linear light to the sRGB transfer curve. */
function encode(linear: Triple): Triple {
  return linear.map((c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)) as Triple;
}

const XYZ_D50_TO_SRGB = [
  3.1338561, -1.6168667, -0.4906146, -0.9787684, 1.9161415, 0.033454, 0.0719453, -0.2289914,
  1.4052427,
];
const XYZ_D65_TO_SRGB = [
  3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259,
  1.0572252,
];
const LMS_TO_SRGB = [
  4.0767416621, -3.3077115913, 0.2309699292, -1.2684380046, 2.6097574011, -0.3413193965,
  -0.0041960863, -0.7034186147, 1.707614701,
];

function labToSrgb([l, a, b]: Triple): Triple {
  const fy = (l + 16) / 116;
  const cube = (f: number): number =>
    f ** 3 > 216 / 24389 ? f ** 3 : (116 * f - 16) / (24389 / 27);
  const xyz: Triple = [cube(fy + a / 500) * 0.96422, cube(fy), cube(fy - b / 200) * 0.82521];
  return encode(transformBy(XYZ_D50_TO_SRGB, xyz));
}

function oklabToSrgb([l, a, b]: Triple): Triple {
  const lms: Triple = [
    (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ];
  return encode(transformBy(LMS_TO_SRGB, lms));
}

/** Lightness, chroma and hue to the rectangular form of the same space. */
const polar = ([l, c, h]: Triple): Triple => [
  l,
  c * Math.cos((h * Math.PI) / 180),
  c * Math.sin((h * Math.PI) / 180),
];

/**
 * The colour functions besides rgb(): what 100% means for each component ('hue' for an angle) and the
 * conversion to sRGB channels of 0..1.
 */
const FUNCTIONS: Readonly<
  Record<string, { units: readonly (number | 'hue')[]; toSrgb(c: Triple): Triple }>
> = {
  hsl: {
    units: ['hue', 100, 100],
    toSrgb: ([h, s, l]) => hslChannels(h, clamp(s / 100, 0, 1), clamp(l / 100, 0, 1)),
  },
  hwb: {
    units: ['hue', 100, 100],
    toSrgb: ([h, w, b]) => {
      const sum = Math.max(100, w + b);
      return hslChannels(h, 1, 0.5).map((c) => c * (1 - (w + b) / sum) + w / sum) as Triple;
    },
  },
  lab: { units: [100, 125, 125], toSrgb: labToSrgb },
  lch: { units: [100, 150, 'hue'], toSrgb: (c) => labToSrgb(polar(c)) },
  oklab: { units: [1, 0.4, 0.4], toSrgb: oklabToSrgb },
  oklch: { units: [1, 0.4, 'hue'], toSrgb: (c) => oklabToSrgb(polar(c)) },
};

/**
 * The spaces of color(). The wide-gamut RGB spaces are read as if they were sRGB: white, black and greys are the
 * same or nearly so, and saturated colours come out a little duller, which does not matter for a contrast check.
 */
const SPACES: Readonly<Record<string, (c: Triple) => Triple>> = {
  srgb: (c) => c,
  'display-p3': (c) => c,
  'a98-rgb': (c) => c,
  'prophoto-rgb': (c) => c,
  rec2020: (c) => c,
  'srgb-linear': encode,
  xyz: (c) => encode(transformBy(XYZ_D65_TO_SRGB, c)),
  'xyz-d65': (c) => encode(transformBy(XYZ_D65_TO_SRGB, c)),
  'xyz-d50': (c) => encode(transformBy(XYZ_D50_TO_SRGB, c)),
};

function converted(
  parts: string[],
  units: readonly (number | 'hue')[],
  toSrgb: (c: Triple) => Triple,
): Rgba | null {
  const values = units.map((unit, i) =>
    unit === 'hue' ? hue(parts[i]) : component(parts[i], unit),
  );
  if (values.includes(null)) return null;
  const channels = toSrgb(values as Triple).map((c) => String(clamp(c, 0, 1)));
  return fromParts([...channels, ...parts.slice(3)], 1);
}

/**
 * Parses one CSS colour: hex, a name, 'transparent', rgb(), hsl(), hwb(), lab(), lch(), oklab(), oklch() and color(),
 * in the comma or the space syntax. Null for anything that depends on the page (currentcolor, var(), color-mix() …).
 */
export function parseCssColor(input: string): Rgba | null {
  const s = input.trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (s.startsWith('#')) return fromHex(s);
  const named = NAMED.get(s);
  if (named) return fromHex(`#${named}`);
  const fn = /^([a-z]+)\(([^()]*)\)$/.exec(s);
  if (!fn?.[1] || !fn[2]) return null;
  // The legacy names rgba() and hsla() are aliases.
  const name = fn[1].replace(/^(rgb|hsl)a$/, '$1');
  const parts = fn[2].trim().split(/\s*[,/]\s*|\s+/);
  if (name === 'rgb') return fromParts(parts, 255);
  if (name === 'color') {
    const toSrgb = Object.hasOwn(SPACES, parts[0] ?? '') ? SPACES[parts[0] ?? ''] : undefined;
    return toSrgb ? converted(parts.slice(1), [1, 1, 1], toSrgb) : null;
  }
  const space = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
  return space ? converted(parts, space.units, space.toSrgb) : null;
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
