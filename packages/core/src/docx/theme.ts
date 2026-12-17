import {
  BLACK,
  NAMED_COLORS,
  parseHex,
  type Rgb,
  shade,
  tint,
  transformLuminance,
  WHITE,
} from './color';
import { attr, child, type Document, type Element, elements, inNs, intAttr } from './xml';

/** Resolved theme colour scheme plus the document's w:clrSchemeMapping. */
export interface Theme {
  /** dk1, lt1, dk2, lt2, accent1..6, hlink, folHlink */
  scheme: ReadonlyMap<string, Rgb>;
  /** bg1/tx1/bg2/tx2 → scheme key */
  mapping: ReadonlyMap<string, string>;
}

/** A painted colour with opacity (0..1). */
export interface Rgba {
  rgb: Rgb;
  alpha: number;
}

const DEFAULT_MAPPING: ReadonlyArray<[string, string]> = [
  ['bg1', 'lt1'],
  ['tx1', 'dk1'],
  ['bg2', 'lt2'],
  ['tx2', 'dk2'],
];

/** WordprocessingML colour names (ST_ThemeColor / ST_WmlColorSchemeIndex) → DrawingML scheme names. */
const WML_NAMES: Readonly<Record<string, string>> = {
  dark1: 'dk1',
  light1: 'lt1',
  dark2: 'dk2',
  light2: 'lt2',
  hyperlink: 'hlink',
  followedHyperlink: 'folHlink',
  background1: 'bg1',
  text1: 'tx1',
  background2: 'bg2',
  text2: 'tx2',
};

const SETTINGS_MAPPING_ATTRS: ReadonlyArray<[string, string]> = [
  ['bg1', 'bg1'],
  ['t1', 'tx1'],
  ['bg2', 'bg2'],
  ['t2', 'tx2'],
];

/** Without a theme part only black/white are known; other theme colours stay unresolved. */
const FALLBACK_THEME: Theme = {
  scheme: new Map([
    ['dk1', BLACK],
    ['lt1', WHITE],
  ]),
  mapping: new Map(DEFAULT_MAPPING),
};

export function parseTheme(theme: Document | null, settings: Document | null): Theme {
  const scheme = new Map(FALLBACK_THEME.scheme);
  const root = theme?.documentElement;
  const elementsEl = root ? findDescendant(root, 'themeElements') : undefined;
  const clrScheme = elementsEl ? findDescendant(elementsEl, 'clrScheme') : undefined;
  if (clrScheme) {
    for (const slot of elements(clrScheme)) {
      const colorEl = elements(slot)[0];
      const rgb = colorEl ? baseColor(colorEl, FALLBACK_THEME) : null;
      if (rgb && slot.localName) scheme.set(slot.localName, rgb);
    }
  }
  const mapping = new Map(DEFAULT_MAPPING);
  const mapEl = settings?.documentElement
    ? child(settings.documentElement, 'w', 'clrSchemeMapping')
    : undefined;
  for (const [attrName, key] of SETTINGS_MAPPING_ATTRS) {
    const v = attr(mapEl, 'w', attrName);
    const target = v ? WML_NAMES[v] : undefined;
    if (target) mapping.set(key, target);
  }
  return { scheme, mapping };
}

function findDescendant(el: Element, local: string): Element | undefined {
  for (const c of elements(el)) {
    if (c.localName === local && inNs(c, 'a')) return c;
    const deeper = findDescendant(c, local);
    if (deeper) return deeper;
  }
  return undefined;
}

/** Scheme colour by DrawingML (bg1, accent1, dk2…) or WordprocessingML (background1, dark2…) name. */
function schemeColor(theme: Theme, name: string): Rgb | null {
  const key = WML_NAMES[name] ?? name;
  const mapped = theme.mapping.get(key) ?? key;
  return theme.scheme.get(mapped) ?? null;
}

/**
 * w:color / w:shd style theme reference: themeColor plus optional themeTint / themeShade (hex bytes),
 * applied to HSL luminance as Word does.
 */
export function wmlThemeColor(
  theme: Theme,
  name: string | undefined,
  tintHex: string | undefined,
  shadeHex: string | undefined,
): Rgb | null {
  if (!name || name === 'none') return null;
  let rgb = schemeColor(theme, name);
  if (!rgb) return null;
  const t = tintHex ? Number.parseInt(tintHex, 16) : Number.NaN;
  const s = shadeHex ? Number.parseInt(shadeHex, 16) : Number.NaN;
  if (Number.isFinite(t) && t >= 0 && t < 255) rgb = transformLuminance(rgb, t / 255, 1 - t / 255);
  if (Number.isFinite(s) && s >= 0 && s < 255) rgb = transformLuminance(rgb, s / 255, 0);
  return rgb;
}

function baseColor(el: Element, theme: Theme): Rgb | null {
  switch (el.localName) {
    case 'srgbClr':
      return parseHex(attr(el, inNs(el, 'w14') ? 'w14' : null, 'val'));
    case 'sysClr':
      return (
        parseHex(attr(el, null, 'lastClr')) ??
        NAMED_COLORS[(attr(el, null, 'val') ?? '').toLowerCase()] ??
        null
      );
    case 'schemeClr':
      return schemeColor(theme, attr(el, inNs(el, 'w14') ? 'w14' : null, 'val') ?? '');
    case 'prstClr':
      return NAMED_COLORS[(attr(el, null, 'val') ?? '').toLowerCase()] ?? null;
    case 'scrgbClr': {
      const pct = ['r', 'g', 'b'].map((k) => intAttr(el, null, k));
      if (pct.some((v) => v === undefined)) return null;
      return pct.map((v) => {
        const lin = Math.min(1, Math.max(0, (v ?? 0) / 100000));
        const s = lin <= 0.0031308 ? lin * 12.92 : 1.055 * lin ** (1 / 2.4) - 0.055;
        return Math.round(s * 255);
      }) as unknown as Rgb;
    }
    default:
      return null;
  }
}

/**
 * A DrawingML colour element (a:srgbClr, a:schemeClr, … or the w14: equivalents) with its transforms.
 * In w14 text effects the alpha child is a transparency; in DrawingML it is an opacity.
 */
function drawingColor(el: Element, theme: Theme): Rgba | null {
  let rgb = baseColor(el, theme);
  if (!rgb) return null;
  const w14 = inNs(el, 'w14');
  const ns = w14 ? 'w14' : null;
  let alpha = 1;
  let lumMod = 1;
  let lumOff = 0;
  for (const t of elements(el)) {
    const raw = intAttr(t, ns, 'val');
    if (raw === undefined) continue;
    const v = raw / 100000;
    switch (t.localName) {
      case 'alpha':
        alpha = w14 ? 1 - v : v;
        break;
      case 'lumMod':
        lumMod = v;
        break;
      case 'lumOff':
        lumOff = v;
        break;
      case 'tint':
        rgb = tint(rgb, v);
        break;
      case 'shade':
        rgb = shade(rgb, v);
        break;
    }
  }
  if (lumMod !== 1 || lumOff !== 0) rgb = transformLuminance(rgb, lumMod, lumOff);
  return { rgb, alpha: Math.min(1, Math.max(0, alpha)) };
}

/** First colour child of a fill element (a:solidFill, w14:solidFill, a:fillRef…). */
export function fillColor(fillEl: Element, theme: Theme): Rgba | null {
  const colorEl = elements(fillEl)[0];
  return colorEl ? drawingColor(colorEl, theme) : null;
}
