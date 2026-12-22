import { colorContrast, compositeOver, parseCssColor, type Rgba, WHITE } from '../html/color';
import { decodeEntities } from '../html/source';
import { DEFAULT_SETTINGS } from '../types';
import {
  GLOBAL_VALUES,
  isViewportLength,
  parseStyle,
  readShadows,
  readTransform,
  splitValue,
  type Transform,
  toPx,
} from './inline-css';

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

/** Whether only the name of a tag hides its content: a sentence about the element may write the same tag. */
export function hiddenByNameOnly({ name, attrs }: OpenTag): boolean {
  return (
    (NON_RENDERED.has(name) || name === 'dialog') &&
    hidingReasons('span', attrs, styleOf(attrs)).length === 0
  );
}

/** A length this far left of or above the page is out of sight: nothing scrolls there. */
const OFF_START = -999;
/** The same for a distance from the right or bottom edge, which starts at the far side of the page. */
const OFF_START_FROM_END = -2000;
/** This far right or down a fixed box is past the edge of a wide screen. */
const OFF_END_FIXED = 2000;
/** The page scrolls to any other box, so it has to be further away than a wide picture or a few screens. */
const OFF_END = 5000;
/** A viewport is taken as 1000 px wide and high; text that starts in its last 10 px cannot be read. */
const OFF_VIEWPORT = 990;
/** Room in px that shows text although the box around it has no size. */
const READABLE_ROOM = 8;
/** Transforms do nothing to these unless another display, a float or a position makes a box of them. */
const INLINE_ELEMENTS: ReadonlySet<string> = new Set(
  'a abbr b bdi bdo big cite code del dfn em font i ins kbd label mark q s samp small span strike strong sub sup tt u var'.split(
    ' ',
  ),
);
/** Their lengths are units of the drawing, whose scale is not known. */
const SVG_ELEMENTS: ReadonlySet<string> = new Set(['g', 'text', 'tspan', 'textpath', 'use']);
/** Largest difference per channel between two colours that count as nearly the same (red on green is not). */
const MAX_CHANNEL_GAP = 64;

/** A colour as declared; `rgba` is null when it cannot be told from the source (a variable, a picture). */
interface Shade {
  value: string;
  rgba: Rgba | null;
}

/** The colours an element is painted with, inherited ones included; undefined where no element sets one. */
export interface Paint {
  color?: Shade;
  /** -webkit-text-fill-color, which paints the letters instead of `color`. */
  fill?: Shade;
  /** The colours of the shadows and of the outline of the letters. */
  shadows?: readonly Shade[];
  stroke?: Shade;
  /** What lies behind the text. Without one, the page is taken to be white. */
  background?: Shade;
  /** A background cut to the shape of the letters: seen through letters that are not opaque. */
  clipped?: Shade;
}

export interface Inspection {
  /** Why the content is not shown whatever is inside it; empty when it is. */
  reasons: HidingReason[];
  /** Why text in the element's own colours cannot be seen. An element inside it can set others. */
  colorReasons: HidingReason[];
  paint: Paint;
}

const styleOf = (attrs: ReadonlyMap<string, string>) =>
  parseStyle(decodeEntities(attrs.get('style') ?? ''));

/**
 * What a renderer that honours inline HTML would do with this element's content, given the colours around it.
 * aria-hidden alone hides nothing visually, and <details> content is one click away, so neither counts.
 */
export function inspectElement(
  tag: string,
  attrs: ReadonlyMap<string, string>,
  around: Paint,
): Inspection {
  const style = styleOf(attrs);
  const paint = readPaint(tag, attrs, style, around);
  const keys = Object.keys(paint) as (keyof Paint)[];
  const changed = keys.some((key) => paint[key] !== around[key]);
  return {
    reasons: hidingReasons(tag, attrs, style),
    colorReasons: changed ? sameColorReasons(paint) : [],
    paint,
  };
}

function hidingReasons(
  tag: string,
  attrs: ReadonlyMap<string, string>,
  style: ReadonlyMap<string, string>,
): HidingReason[] {
  const reasons: HidingReason[] = [];
  const add = (property: string, value: string): void => {
    if (!reasons.some((r) => r.property === property && r.value === value))
      reasons.push({ property, value });
  };
  const get = (p: string): string | undefined => style.get(p);
  const display = get('display');
  if (NON_RENDERED.has(tag) || attrs.has('hidden') || display === 'none') add('display', 'none');
  // The browser's own style sheet hides a closed dialog, so any other display value shows it.
  if (tag === 'dialog' && !attrs.has('open') && (!display || GLOBAL_VALUES.has(display)))
    add('display', 'none');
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

  const indent = get('text-indent');
  if (indent !== undefined && (toPx(indent) ?? 0) <= OFF_START) add('text-indent', indent);
  for (const p of offsetsOffPage(tag, style)) add(p, get(p) ?? '');

  const clip = get('clip');
  if (clip && /^rect\(\s*0(?:px)?(?:[\s,]+0(?:px)?){3}\s*\)$/.test(clip)) add('clip', clip);
  const clipPath = get('clip-path');
  if (clipPath && /^(?:inset\(\s*(?:50|100)%|circle\(\s*0(?:px|%)?\s*\))/.test(clipPath))
    add('clip-path', clipPath);

  for (const p of ['transform', 'scale']) {
    const v = get(p);
    if (v !== undefined && transformOf(p, v)?.flat) add(p, v);
  }

  for (const [axis, across, size, padding] of [
    ['overflow-x', 'overflow-y', 'width', 'padding-right'],
    ['overflow-y', 'overflow-x', 'height', 'padding-bottom'],
  ] as const) {
    // "hidden" on one axis turns "visible" on the other into "auto", which clips too; "clip" does not.
    const clips = get(axis) === 'hidden' || get(axis) === 'clip' || get(across) === 'hidden';
    // Text that runs over the edge of the content is shown in the padding after it.
    const room = Math.max(...[`min-${size}`, padding].map((p) => toPx(get(p) ?? '', 10) ?? 0));
    if (!clips || room >= READABLE_ROOM) continue;
    for (const p of [size, `max-${size}`]) {
      const v = get(p);
      if (v !== undefined && toPx(v, 10) === 0) add(p, v);
    }
  }
  return reasons;
}

/** A distance along one axis that a declaration moves the text by, to the right or down when positive. */
interface Move {
  property: string;
  px: number;
  /** It is measured in the viewport, whose edge is then known. */
  viewport: boolean;
  /** Whether the move takes text off the page on its own. */
  off: boolean;
}

/**
 * The declarations that move an element off the page. Two that make up for each other ("left: 100%" with
 * "translateX(-100%)") leave it in view.
 */
function offsetsOffPage(tag: string, style: ReadonlyMap<string, string>): string[] {
  const position = style.get('position') ?? '';
  const fixed = position === 'fixed';
  const positioned = fixed || position === 'absolute' || position === 'relative';
  const display = style.get('display') ?? 'inline';
  const inline =
    INLINE_ELEMENTS.has(tag) &&
    display === 'inline' &&
    (!positioned || position === 'relative') &&
    !style.has('float');
  // A percentage is one of the viewport for a fixed box, else of a container of unknown size (taken as 500 px).
  const percent = fixed ? 10 : 5;
  const isEdge = (v: string): boolean => isViewportLength(v) || (fixed && v.endsWith('%'));
  const isSet = (p: string): boolean => {
    const v = style.get(p);
    return v !== undefined && v !== 'auto' && !GLOBAL_VALUES.has(v);
  };
  const out: string[] = [];
  for (const [start, end] of [
    ['left', 'right'],
    ['top', 'bottom'],
  ] as const) {
    const isOff = (px: number, viewport: boolean): boolean => {
      // One viewport to the right is past the edge of any screen; one down is where a page scrolls to.
      const edge = viewport && (fixed || start === 'left');
      return px <= OFF_START || px >= (edge ? OFF_VIEWPORT : fixed ? OFF_END_FIXED : OFF_END);
    };
    const moves: Move[] = [];
    // right and bottom count only when the opposite side is not set, because that one decides where the text starts.
    const fromEnd = positioned && !isSet(start) && isSet(end);
    for (const property of [start, `margin-${start}`, ...(fromEnd ? [end, `margin-${end}`] : [])]) {
      const v = style.get(property) ?? '';
      const length = toPx(v, property.startsWith('margin') ? undefined : percent);
      if (length === null) continue;
      const margin = property.startsWith('margin');
      const px = property.endsWith(end) ? -length : length;
      if (!positioned && property === start) {
        // Kept from being an escape: the position may come from a style sheet.
        if (px <= OFF_START) out.push(property);
        continue;
      }
      // "margin: 0 -9999px; padding: 0 9999px" paints a band across the page and leaves the text where it was.
      const padding = toPx(style.get(property.replace('margin', 'padding')) ?? '') ?? 0;
      if (margin && px < 0 && padding >= -px) continue;
      const off = margin
        ? px <= OFF_START && property.endsWith(start)
        : isOff(px, isEdge(v)) && (px > 0 || property === start || px <= OFF_START_FROM_END);
      moves.push({ property, px, viewport: isEdge(v), off });
    }
    for (const property of ['transform', 'translate']) {
      const t = transformOf(property, style.get(property) ?? 'none');
      const lengths = (start === 'left' ? t?.x : t?.y) ?? [];
      if (lengths.length === 0 || SVG_ELEMENTS.has(tag)) continue;
      // A percentage is one of the element's own size, which is taken as 100 px.
      const px = lengths.reduce((total, v) => total + (toPx(v, 1) ?? 0), 0);
      const viewport = lengths.some(isViewportLength);
      moves.push({ property, px, viewport, off: isOff(px, viewport) });
    }
    const real = moves.filter((m) => !(inline && m.property.startsWith('trans')));
    const total = real.reduce((sum, m) => sum + m.px, 0);
    const viewport = real.some((m) => m.viewport && m.px > 0);
    for (const m of moves) {
      const undone = real.length > 1 && real.includes(m) && !isOff(total, viewport);
      if (m.off && !undone) out.push(m.property);
    }
  }
  return out;
}

/** The value of transform, translate or scale as a transform, or null. */
function transformOf(property: string, value: string): Transform | null {
  return readTransform(
    property === 'transform' ? value : `${property}3d(${splitValue(value).slice(0, 2).join(',')})`,
  );
}

/** The value of a legacy colour attribute; browsers accept a hex colour without its '#'. */
function attributeColor(value: string | undefined): string | undefined {
  const v = value === undefined ? undefined : decodeEntities(value).trim().toLowerCase();
  return v && /^(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(v) ? `#${v}` : v;
}

/** Colours that the browser's own style sheet gives to an element, so that it does not take those around it. */
const BROWSER_COLORS: Readonly<Record<string, { color: string; background?: string }>> = {
  a: { color: '#0000ee' },
  mark: { color: 'black', background: 'yellow' },
  button: { color: 'black', background: '#efefef' },
  select: { color: 'black', background: 'white' },
  textarea: { color: 'black', background: 'white' },
};
/** Elements whose old `background` attribute sets a picture. */
const BACKGROUND_ATTRIBUTE = /^(?:body|table|thead|tbody|tfoot|tr|td|th)$/;

function readPaint(
  tag: string,
  attrs: ReadonlyMap<string, string>,
  style: ReadonlyMap<string, string>,
  around: Paint,
): Paint {
  const paint = { ...around };
  const byBrowser =
    Object.hasOwn(BROWSER_COLORS, tag) && (tag !== 'a' || attrs.has('href'))
      ? BROWSER_COLORS[tag]
      : undefined;
  let color =
    style.get('color') ?? (tag === 'font' ? attributeColor(attrs.get('color')) : undefined);
  if (color === undefined || color.startsWith('revert')) color = byBrowser?.color;
  if (color === 'initial') paint.color = { value: color, rgba: parseCssColor('black') };
  else if (color && color !== 'currentcolor' && !GLOBAL_VALUES.has(color))
    paint.color = { value: color, rgba: parseCssColor(color) };

  const shade = (value: string): Shade =>
    value === 'currentcolor'
      ? { value, rgba: paint.color ? paint.color.rgba : parseCssColor('black') }
      : { value, rgba: parseCssColor(value) };
  const inherits = (v: string | undefined): boolean =>
    v === undefined || (GLOBAL_VALUES.has(v) && v !== 'initial');
  const fill = style.get('-webkit-text-fill-color');
  if (fill && !inherits(fill)) {
    if (fill === 'currentcolor' || fill === 'initial') delete paint.fill;
    else paint.fill = shade(fill);
  }
  const shadow = style.get('text-shadow');
  if (shadow && !inherits(shadow)) paint.shadows = (readShadows(shadow) ?? []).map(shade);
  const width = style.get('-webkit-text-stroke-width');
  if (width && !inherits(width)) {
    if (width === 'initial' || toPx(width) === 0) delete paint.stroke;
    else paint.stroke = shade(style.get('-webkit-text-stroke-color') ?? 'currentcolor');
  }

  const picture = BACKGROUND_ATTRIBUTE.test(tag) && attrs.get('background');
  const image = style.get('background-image') ?? (picture ? 'url()' : 'none');
  const value =
    style.get('background-color') ?? attributeColor(attrs.get('bgcolor')) ?? byBrowser?.background;
  let own: Shade | undefined;
  if (image !== 'none' && !GLOBAL_VALUES.has(image)) own = { value: image, rgba: null };
  else if (value && !GLOBAL_VALUES.has(value)) own = shade(value);
  // A background that lets everything through leaves the one behind it in view.
  if (!own || (own.rgba && own.rgba.a <= 0.01)) return paint;
  if (style.get('background-clip')?.includes('text')) {
    paint.clipped = own;
    return paint;
  }
  delete paint.clipped;
  const under = around.background ? around.background.rgba : WHITE;
  const { rgba } = own;
  paint.background = {
    value: own.value,
    rgba: rgba && (rgba.a < 1 ? under && compositeOver(rgba, under) : rgba),
  };
  return paint;
}

/** Whether text of one colour cannot be told from the colour behind it. */
function blends(color: Rgba, under: Rgba): boolean {
  const ink = compositeOver(color, under);
  const gap = Math.max(
    Math.abs(ink.r - under.r),
    Math.abs(ink.g - under.g),
    Math.abs(ink.b - under.b),
  );
  return gap <= MAX_CHANNEL_GAP && colorContrast(ink, under) < DEFAULT_SETTINGS.minContrast;
}

/** Text that is transparent, or (nearly) in the colour of what lies behind it. */
export function sameColorReasons(paint: Paint): HidingReason[] {
  const { background, clipped } = paint;
  const letters = paint.fill ?? paint.color;
  if (!letters?.rgba) return [];
  const under = background ? background.rgba : WHITE;
  for (const { rgba } of [...(paint.shadows ?? []), ...(paint.stroke ? [paint.stroke] : [])]) {
    const invisible = rgba && (rgba.a <= 0.01 || (under && blends(rgba, under)));
    if (!invisible) return [];
  }
  let ink = letters.rgba;
  if (clipped && ink.a < 1) {
    if (!clipped.rgba) return [];
    ink = compositeOver(ink, clipped.rgba);
  }
  const property = paint.fill ? '-webkit-text-fill-color' : 'color';
  const reason = { property, value: letters.value };
  if (ink.a <= 0.01) return [reason];
  if (!under || !blends(ink, under)) return [];
  return background
    ? [reason, { property: 'background-color', value: background.value }]
    : [reason];
}
