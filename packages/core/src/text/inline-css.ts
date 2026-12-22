import { parseCssColor } from '../html/color';

/** Comments, strings, unquoted url()s and escapes are single tokens, so a ';' or ':' in them separates nothing. */
const TOKEN =
  /\/\*[\s\S]*?(?:\*\/|$)|"[^"\\\n]*(?:\\[\s\S][^"\\\n]*)*"?|'[^'\\\n]*(?:\\[\s\S][^'\\\n]*)*'?|url\(\s*(?!["'\s])[^)]*\)?|\\[\s\S]?|[;:()[\]{}]|[^;:()[\]{}"'\\/u]+|[\s\S]/gi;
const ESCAPE = /\\(?:([0-9a-f]{1,6})\s?|\n|([\s\S]))/gi;
const IMPORTANT = /!\s*important\s*$/;
/** calc() around a single value is that value. */
const TRIVIAL_CALC = /calc\(\s*([^()\s]+)\s*\)/g;

/** [name, value] of each declaration, lower-cased, without comments and with escapes decoded. */
function declarations(style: string): [string, string][] {
  const out: [string, string][] = [];
  let name: string | null = null;
  let buffer = '';
  let brackets = 0;
  let parens = 0;
  const flush = (): void => {
    if (name !== null) out.push([decode(name), decode(buffer + ')'.repeat(parens))]);
    name = null;
    buffer = '';
    brackets = 0;
    parens = 0;
  };
  for (const [token] of style.matchAll(TOKEN)) {
    if (token === ';' && brackets === 0 && parens === 0) {
      flush();
    } else if (token === ':' && name === null) {
      name = buffer;
      buffer = '';
    } else {
      if (token === '(') parens++;
      else if (token === ')') parens = Math.max(0, parens - 1);
      else if (token === '[' || token === '{') brackets++;
      else if (token === ']' || token === '}') brackets = Math.max(0, brackets - 1);
      // A comment separates tokens: "no/**/ne" is not "none".
      buffer += token.startsWith('/*') ? ' ' : token;
    }
  }
  flush();
  return out;
}

/** An escaped space or control character is part of a name, not white space: "none\9" is not "none". */
function decode(raw: string): string {
  return raw
    .trim()
    .replace(ESCAPE, (_, hex?: string, char?: string) => {
      if (hex === undefined) return char?.trim() === '' ? '\u{fffd}' : (char ?? '');
      const cp = Number.parseInt(hex, 16);
      return cp > 0x20 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '\u{fffd}';
    })
    .toLowerCase();
}

/** The parts of a value between white space, commas and slashes outside brackets. */
export function splitValue(value: string, separator = /[\s,/]/): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= value.length; i++) {
    const c = value[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    if (i < value.length && (depth > 0 || !separator.test(c ?? ''))) continue;
    if (i > start) out.push(value.slice(start, i));
    start = i + 1;
  }
  return out;
}

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

/** Values that every property takes. */
export const GLOBAL_VALUES = words('inherit initial unset revert revert-layer');
const FUNCTION_VALUE = /^[a-z-]+\(/;
const LENGTH_WORDS = words(
  'auto none normal min-content max-content fit-content stretch xx-small x-small small medium large x-large ' +
    'xx-large xxx-large smaller larger math',
);
const OVERFLOW_WORDS = words('visible hidden clip scroll auto overlay');
const DISPLAY_WORDS = words(
  'none contents block inline flow flow-root list-item run-in inline-block table inline-table table-row ' +
    'table-cell table-column table-row-group table-column-group table-header-group table-footer-group table-caption ' +
    'flex inline-flex grid inline-grid grid-lanes inline-grid-lanes ruby ruby-base ruby-text ruby-base-container ' +
    'ruby-text-container math -webkit-box -webkit-inline-box -webkit-flex -webkit-inline-flex',
);
const BACKGROUND_WORDS = words(
  'repeat repeat-x repeat-y no-repeat space round scroll fixed local left right top bottom center cover contain ' +
    'auto border-box padding-box content-box border-area text none',
);
/** System colours: valid, but their value is the browser's. */
const SYSTEM_COLOR =
  /^(?:currentcolor|accentcolor|field|highlight|mark|button(?:face|border)|[a-z]+text)$/;
const IMAGE = /^(?:url|[a-z-]*(?:gradient|image|image-set|element|cross-fade|paint))\(/;

const isLength = (v: string): boolean =>
  toPx(v) !== null || LENGTH_WORDS.has(v) || FUNCTION_VALUE.test(v);
const isColor = (v: string): boolean =>
  parseCssColor(v) !== null || SYSTEM_COLOR.test(v) || FUNCTION_VALUE.test(v);
const oneOf =
  (set: ReadonlySet<string>) =>
  (v: string): boolean =>
    set.has(v);

const LENGTH_PROPERTIES =
  /^(?:left|right|top|bottom|(?:margin|padding)-(?:left|right|top|bottom)|(?:max-|min-)?(?:width|height)|font-size|text-indent)$/;
/** A browser drops a declaration with an invalid value, so an earlier one stays in force. */
const VALID: Readonly<Record<string, (value: string) => boolean>> = {
  display: (v) => v.split(/\s+/).every(oneOf(DISPLAY_WORDS)),
  visibility: oneOf(words('visible hidden collapse')),
  'content-visibility': oneOf(words('visible hidden auto')),
  position: oneOf(words('static relative absolute fixed sticky -webkit-sticky')),
  'overflow-x': oneOf(OVERFLOW_WORDS),
  'overflow-y': oneOf(OVERFLOW_WORDS),
  opacity: (v) =>
    /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?%?$/.test(v) || FUNCTION_VALUE.test(v),
  color: isColor,
  'background-color': isColor,
  'background-clip': (v) => splitValue(v).every(oneOf(BACKGROUND_WORDS)),
  '-webkit-text-fill-color': isColor,
  '-webkit-text-stroke-color': isColor,
  '-webkit-text-stroke-width': (v) => LINE_WIDTHS.has(v) || isLength(v),
  'text-shadow': (v) => v === 'none' || readShadows(v) !== null,
  transform: (v) => v === 'none' || readTransform(v) !== null,
};

const LINE_WIDTHS = words('thin medium thick');

/** The colour of each shadow in a list ('currentcolor' where none is given); null when the value is invalid. */
export function readShadows(value: string): string[] | null {
  const out: string[] = [];
  for (const shadow of splitValue(value, /,/)) {
    const parts = splitValue(shadow);
    const colors = parts.filter((v) => toPx(v) === null && isColor(v));
    const lengths = parts.length - colors.length;
    if (colors.length > 1 || lengths < 2 || lengths > 4) return null;
    if (!parts.every((v) => isColor(v) || toPx(v) !== null)) return null;
    out.push(colors[0] ?? 'currentcolor');
  }
  return out.length > 0 ? out : null;
}

function isValid(property: string, value: string): boolean {
  if (GLOBAL_VALUES.has(value) || value.includes('var(')) return true;
  if (LENGTH_PROPERTIES.test(property)) return isLength(value);
  const check = Object.hasOwn(VALID, property) ? VALID[property] : undefined;
  return check === undefined || check(value);
}

/** Other names of a property; the logical ones as in a page written left to right, top to bottom. */
const ALIASES: ReadonlyMap<string, string> = new Map([
  ['-webkit-transform', 'transform'],
  ['-webkit-clip-path', 'clip-path'],
  ['-webkit-opacity', 'opacity'],
  ['-webkit-background-clip', 'background-clip'],
  ['inline-size', 'width'],
  ['block-size', 'height'],
  ['max-inline-size', 'max-width'],
  ['max-block-size', 'max-height'],
  ['overflow-inline', 'overflow-x'],
  ['overflow-block', 'overflow-y'],
  ...[
    ['inset-', ''],
    ['margin-', 'margin-'],
    ['padding-', 'padding-'],
  ].flatMap(([from, to]): [string, string][] => [
    [`${from}inline-start`, `${to}left`],
    [`${from}inline-end`, `${to}right`],
    [`${from}block-start`, `${to}top`],
    [`${from}block-end`, `${to}bottom`],
  ]),
]);

/** Shorthands for sides: with one to four values each takes the last value that is there for it. */
const BOX = /^(inset|margin|padding)(-inline|-block)?$/;

/** The longhand declarations a declaration stands for; none when its value is invalid. */
function expand(name: string, value: string): [string, string][] {
  const box = BOX.exec(name);
  let out: [string, string][];
  if (box) {
    const prefix = box[1] === 'inset' ? '' : `${box[1]}-`;
    const v = splitValue(value);
    const [a = '', b = a, c = a, d = b] = v;
    if (v.length > (box[2] ? 2 : 4)) return [];
    if (box[2] === '-inline')
      out = [
        [`${prefix}left`, a],
        [`${prefix}right`, b],
      ];
    else if (box[2] === '-block')
      out = [
        [`${prefix}top`, a],
        [`${prefix}bottom`, b],
      ];
    else
      out = [
        [`${prefix}top`, a],
        [`${prefix}right`, b],
        [`${prefix}bottom`, c],
        [`${prefix}left`, d],
      ];
  } else if (name === 'overflow') {
    const [x = '', y = x, ...more] = splitValue(value);
    if (more.length > 0) return [];
    out = [
      ['overflow-x', x],
      ['overflow-y', y],
    ];
  } else if (name === 'font') {
    // The size is the first length ("italic 700 0/1 serif"); a number for the weight has no unit.
    const size = splitValue(value).find((v) => toPx(v) !== null);
    out = [['font-size', size ?? 'medium']];
  } else if (name === '-webkit-text-stroke') {
    const parts = splitValue(value);
    const color = parts.find((v) => isColor(v) && toPx(v) === null);
    out = [
      ['-webkit-text-stroke-width', parts.find((v) => v !== color) ?? '0'],
      ['-webkit-text-stroke-color', color ?? 'currentcolor'],
    ];
  } else if (name === 'background') {
    out = backgroundLonghands(value);
  } else {
    out = [[ALIASES.get(name) ?? name, value]];
  }
  return out.every(([p, v]) => isValid(p, v)) ? out : [];
}

function backgroundLonghands(value: string): [string, string][] {
  if (GLOBAL_VALUES.has(value))
    return [
      ['background-color', value],
      ['background-image', 'none'],
      ['background-clip', 'border-box'],
    ];
  let clip = 'border-box';
  let color = 'transparent';
  let image = 'none';
  for (const part of splitValue(value)) {
    // var() may hold an image as well as a colour, so nothing is known about the background then.
    if (IMAGE.test(part) || part.startsWith('var(')) image = part;
    else if (part === 'text') clip = part;
    else if (isColor(part)) color = part;
    else if (!BACKGROUND_WORDS.has(part) && !isLength(part)) return [];
  }
  return [
    ['background-color', color],
    ['background-image', image],
    ['background-clip', clip],
  ];
}

/**
 * The declarations of a style attribute that are in force, as longhands with lower-cased values: the last valid one per
 * property, except that an important one beats the others.
 */
export function parseStyle(style: string): Map<string, string> {
  const out = new Map<string, string>();
  const important = new Set<string>();
  for (const [name, raw] of declarations(style)) {
    const value = raw.replace(IMPORTANT, '').trim().replace(TRIVIAL_CALC, '$1');
    if (!name || !value) continue;
    const wins = IMPORTANT.test(raw);
    for (const [property, v] of expand(name, value)) {
      if (important.has(property) && !wins) continue;
      if (wins) important.add(property);
      out.set(property, v);
    }
  }
  return out;
}

const LENGTH = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)([a-z]+|%)?$/;
const PX_PER_UNIT: Readonly<Record<string, number>> = {
  px: 1,
  pt: 4 / 3,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  em: 16,
  rem: 16,
  lh: 20,
  rlh: 20,
  ic: 16,
  ric: 16,
  cap: 12,
  rcap: 12,
  ex: 8,
  rex: 8,
  ch: 8,
  rch: 8,
};
/** Units of the viewport or of a container. */
const VIEWPORT_UNIT = /^(?:[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))$/;

/**
 * CSS length in px, or null when it is not a plain length. Unitless 0 is 0. An em is 16 px and a viewport unit 10 px
 * (a viewport of 1000 px); `percent` is the length of 1 %, by default that of a font size.
 */
export function toPx(value: string, percent = 0.16): number | null {
  const m = LENGTH.exec(value.trim());
  if (!m) return null;
  const n = Number.parseFloat(m[1] ?? '');
  const unit = m[2];
  if (unit === undefined) return n === 0 ? 0 : null;
  if (unit === '%') return n * percent;
  if (VIEWPORT_UNIT.test(unit)) return n * 10;
  const px = Object.hasOwn(PX_PER_UNIT, unit) ? PX_PER_UNIT[unit] : undefined;
  return px === undefined ? null : n * px;
}

/** Whether a length is measured in the viewport. */
export function isViewportLength(value: string): boolean {
  return VIEWPORT_UNIT.test(LENGTH.exec(value.trim())?.[2] ?? '');
}

export interface Transform {
  /** The translations, as declared, along each axis. */
  x: string[];
  y: string[];
  /** The scale along an axis is 0. */
  flat: boolean;
}

const TRANSFORM_FUNCTION = /\s*([a-z0-9]+)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/y;
const KNOWN_TRANSFORM =
  /^(?:matrix(?:3d)?|perspective|(?:rotate|skew)[xyz]?|(?:translate|scale)(?:[xyz]|3d)?|rotate3d)$/;

/** Scale below which nothing can be seen (the limit that opacity has too). */
const isFlat = (raw: string | undefined): boolean => {
  if (raw === undefined || !/^[-+]?[\d.]/.test(raw)) return false;
  return Math.abs(Number.parseFloat(raw) / (raw.endsWith('%') ? 100 : 1)) <= 0.01;
};

/** The parts of a transform list that can take text out of sight; null when the value is invalid. */
export function readTransform(value: string): Transform | null {
  const out: Transform = { x: [], y: [], flat: false };
  let at = 0;
  while (at < value.length) {
    TRANSFORM_FUNCTION.lastIndex = at;
    const m = TRANSFORM_FUNCTION.exec(value);
    const name = m?.[1] ?? '';
    if (!m || !KNOWN_TRANSFORM.test(name)) return null;
    at += m[0].length;
    const args = splitValue(m[2] ?? '');
    const [a = '', b] = args;
    if (name.startsWith('translate')) {
      if (!args.every(isLength)) return null;
      if (name === 'translatey') out.y.push(a);
      else if (name !== 'translatez') {
        out.x.push(a);
        if (b !== undefined && name !== 'translatex') out.y.push(b);
      }
    } else if (name.startsWith('scale')) {
      if (name !== 'scalez') out.flat ||= isFlat(a) || (name !== 'scalex' && isFlat(b));
    } else if (name === 'matrix') {
      const [sx = 1, ky = 0, kx = 0, sy = 1, dx = 0, dy = 0] = args.map(Number);
      out.flat ||= Math.abs(sx * sy - kx * ky) <= 0.0001;
      out.x.push(`${dx}px`);
      out.y.push(`${dy}px`);
    }
  }
  return at === 0 ? null : out;
}
