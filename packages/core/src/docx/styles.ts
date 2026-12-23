import { BLACK, blend, HIGHLIGHT_COLORS, parseHex, type Rgb, WHITE } from './color';
import { fillColor, type Theme, wmlThemeColor } from './theme';
import {
  attr,
  child,
  childrenNamed,
  type Document,
  type Element,
  elements,
  inNs,
  intAttr,
  isOn,
  onOff,
} from './xml';

/** How a run's glyphs are painted. 'none' = nothing painted (w14:noFill); 'unknown' = gradients etc. */
export type Paint =
  | { kind: 'auto' }
  | { kind: 'none'; element: string }
  | { kind: 'rgb'; rgb: Rgb; alpha: number; element: string }
  | { kind: 'unknown'; element: string };

/** A background layer (shading, highlight, shape fill, page colour). */
export type Fill =
  | { kind: 'none' }
  | { kind: 'rgb'; rgb: Rgb; alpha: number; element: string }
  | { kind: 'unknown'; element: string };

/** Character properties as written at one level of the style hierarchy (undefined = not set). */
export interface RunProps {
  vanish?: boolean;
  specVanish?: boolean;
  color?: Paint;
  textFill?: Paint;
  textOutline?: Paint;
  /** half-points */
  sz?: number;
  szCs?: number;
  /** horizontal scale, percent */
  w?: number;
  /** w:spacing: extra space after each character, points */
  gapPt?: number;
  shd?: Fill;
  highlight?: Fill;
  cs?: boolean;
  rtl?: boolean;
}

/** Paragraph layout as written at one level of the style hierarchy (undefined = not set). Lengths in points. */
export interface ParaProps {
  /** w:spacing w:lineRule; only 'exact' can cut glyphs off. */
  lineRule?: string;
  linePt?: number;
  /** w:ind w:left (w:start). */
  leftPt?: number;
  /** w:ind w:firstLine, or w:hanging as a negative number. */
  firstPt?: number;
  /** The same in characters (w:leftChars, w:firstLineChars, w:hangingChars ÷ 100). Unless zero they win over the lengths. */
  leftChars?: number;
  firstChars?: number;
  /** w:jc */
  align?: string;
  /** w:bidi: "left" is then the right-hand side. */
  bidi?: boolean;
  /** w:framePr gives the paragraph a place of its own. */
  framed?: true;
}

/** Resolved properties of one run. */
export interface EffectiveRun {
  vanish: boolean;
  /** 'direct', 'docDefaults' or the style id that switched w:vanish on. */
  vanishVia?: string;
  specVanish: boolean;
  /** w14:textFill when present, else w:color. */
  paint: Paint;
  outline?: Paint;
  sizeHalfPt: number;
  sizeElement: 'w:sz' | 'w:szCs';
  scalePct: number;
  gapPt: number;
  shd?: Fill;
  highlight?: Fill;
}

/** Word's built-in default when nothing sets a size: 10 pt. */
const DEFAULT_SIZE_HALF_PT = 20;

/** A colour attribute that may be overridden by a theme reference (w:color, w:shd, w:background). */
export function themedColor(
  theme: Theme,
  el: Element,
  valAttr: string,
  themeAttr: string,
  tintAttr: string,
  shadeAttr: string,
): Rgb | 'auto' | undefined {
  const fromTheme = wmlThemeColor(
    theme,
    attr(el, 'w', themeAttr),
    attr(el, 'w', tintAttr),
    attr(el, 'w', shadeAttr),
  );
  if (fromTheme) return fromTheme;
  const val = attr(el, 'w', valAttr);
  if (val === undefined) return undefined;
  if (val.trim().toLowerCase() === 'auto') return 'auto';
  return parseHex(val) ?? undefined;
}

function rgbFill(rgb: Rgb, element: string): Fill {
  return { kind: 'rgb', rgb, alpha: 1, element };
}

const POINTS_PER_UNIT: Readonly<Record<string, number>> = {
  pt: 1,
  pc: 12,
  pi: 12,
  in: 72,
  cm: 72 / 2.54,
  mm: 72 / 25.4,
};

/** A number with an optional unit; undefined when it is neither. Trimmed first: \s* on both sides of the unit is quadratic. */
function measure(value: string | undefined): { n: number; unit: number | undefined } | undefined {
  const m = /^(-?\d+(?:\.\d+)?)\s*(pt|pc|pi|in|cm|mm)?$/.exec(value?.trim() ?? '');
  const n = Number(m?.[1]);
  if (!m || !Number.isFinite(n)) return undefined;
  return { n, unit: m[2] ? POINTS_PER_UNIT[m[2]] : undefined };
}

/** ST_HpsMeasure: half-points, or a universal measure such as '1.5pt'. */
function halfPoints(value: string | undefined): number | undefined {
  const m = measure(value);
  if (!m || m.n < 0) return undefined;
  return m.unit === undefined ? m.n : m.n * 2 * m.unit;
}

/** ST_SignedTwipsMeasure in points: twentieths of a point, or a universal measure such as '-3in'. */
export function twipsToPt(value: string | undefined): number | undefined {
  const m = measure(value);
  if (!m) return undefined;
  return m.unit === undefined ? m.n / 20 : m.n * m.unit;
}

export function parseParaProps(pPr: Element | undefined): ParaProps {
  const p: ParaProps = {};
  if (!pPr) return p;
  const spacing = child(pPr, 'w', 'spacing');
  const line = twipsToPt(attr(spacing, 'w', 'line'));
  // A line height without a rule is a multiple of the line, also when a style below sets 'exact'.
  const lineRule = attr(spacing, 'w', 'lineRule') ?? (line === undefined ? undefined : 'auto');
  if (lineRule !== undefined) p.lineRule = lineRule;
  if (line !== undefined) p.linePt = line;
  const ind = child(pPr, 'w', 'ind');
  const left = twipsToPt(attr(ind, 'w', 'left') ?? attr(ind, 'w', 'start'));
  if (left !== undefined) p.leftPt = left;
  const hanging = twipsToPt(attr(ind, 'w', 'hanging'));
  const first = hanging === undefined ? twipsToPt(attr(ind, 'w', 'firstLine')) : -hanging;
  if (first !== undefined) p.firstPt = first;
  const leftChars = intAttr(ind, 'w', 'leftChars') ?? intAttr(ind, 'w', 'startChars');
  if (leftChars !== undefined) p.leftChars = leftChars / 100;
  const hangingChars = intAttr(ind, 'w', 'hangingChars');
  const firstChars =
    hangingChars === undefined ? intAttr(ind, 'w', 'firstLineChars') : -hangingChars;
  if (firstChars !== undefined) p.firstChars = firstChars / 100;
  const align = attr(child(pPr, 'w', 'jc'), 'w', 'val');
  if (align !== undefined) p.align = align;
  const bidi = onOff(child(pPr, 'w', 'bidi'));
  if (bidi !== undefined) p.bidi = bidi;
  if (child(pPr, 'w', 'framePr')) p.framed = true;
  return p;
}

/** w:shd → the colour a viewer paints (pattern colour mixed into the fill). */
export function parseShd(el: Element | undefined, theme: Theme): Fill | undefined {
  if (!el) return undefined;
  const pattern = attr(el, 'w', 'val') ?? 'clear';
  if (pattern === 'nil') return { kind: 'none' };
  const fill = themedColor(theme, el, 'fill', 'themeFill', 'themeFillTint', 'themeFillShade');
  const color = themedColor(theme, el, 'color', 'themeColor', 'themeTint', 'themeShade');
  const fillRgb = fill === 'auto' ? undefined : fill;
  const patternRgb = color === 'auto' || color === undefined ? BLACK : color;
  if (pattern === 'clear') return fillRgb ? rgbFill(fillRgb, 'w:shd') : { kind: 'none' };
  if (pattern === 'solid') return rgbFill(patternRgb, 'w:shd');
  const pct = /^pct(\d+)$/.exec(pattern);
  if (pct) return rgbFill(blend(patternRgb, fillRgb ?? WHITE, Number(pct[1]) / 100), 'w:shd');
  return { kind: 'unknown', element: 'w:shd' };
}

function parseW14Paint(el: Element, theme: Theme, element: string): Paint | undefined {
  for (const c of elements(el)) {
    if (!inNs(c, 'w14')) continue;
    if (c.localName === 'noFill') return { kind: 'none', element };
    if (c.localName === 'solidFill') {
      const col = fillColor(c, theme);
      return col
        ? { kind: 'rgb', rgb: col.rgb, alpha: col.alpha, element }
        : { kind: 'unknown', element };
    }
    if (c.localName === 'gradFill') return { kind: 'unknown', element };
  }
  return undefined;
}

export function parseRunProps(rPr: Element | undefined, theme: Theme): RunProps {
  const p: RunProps = {};
  if (!rPr) return p;
  const vanish = onOff(child(rPr, 'w', 'vanish'));
  if (vanish !== undefined) p.vanish = vanish;
  const specVanish = onOff(child(rPr, 'w', 'specVanish'));
  if (specVanish !== undefined) p.specVanish = specVanish;
  const colorEl = child(rPr, 'w', 'color');
  if (colorEl) {
    const c = themedColor(theme, colorEl, 'val', 'themeColor', 'themeTint', 'themeShade');
    if (c === 'auto') p.color = { kind: 'auto' };
    else if (c) p.color = { kind: 'rgb', rgb: c, alpha: 1, element: 'w:color' };
  }
  const textFill = child(rPr, 'w14', 'textFill');
  if (textFill) {
    const paint = parseW14Paint(textFill, theme, 'w14:textFill');
    if (paint) p.textFill = paint;
  }
  const textOutline = child(rPr, 'w14', 'textOutline');
  if (textOutline) {
    const paint = parseW14Paint(textOutline, theme, 'w14:textOutline');
    if (paint) p.textOutline = paint;
  }
  const sz = halfPoints(attr(child(rPr, 'w', 'sz'), 'w', 'val'));
  if (sz !== undefined) p.sz = sz;
  const szCs = halfPoints(attr(child(rPr, 'w', 'szCs'), 'w', 'val'));
  if (szCs !== undefined) p.szCs = szCs;
  const w = Number.parseFloat(attr(child(rPr, 'w', 'w'), 'w', 'val') ?? '');
  if (w > 0) p.w = w;
  const gap = twipsToPt(attr(child(rPr, 'w', 'spacing'), 'w', 'val'));
  if (gap !== undefined) p.gapPt = gap;
  const shd = parseShd(child(rPr, 'w', 'shd'), theme);
  if (shd) p.shd = shd;
  const hl = attr(child(rPr, 'w', 'highlight'), 'w', 'val');
  if (hl !== undefined) {
    const rgb = HIGHLIGHT_COLORS[hl];
    p.highlight = rgb ? rgbFill(rgb, 'w:highlight') : { kind: 'none' };
  }
  const cs = onOff(child(rPr, 'w', 'cs'));
  if (cs !== undefined) p.cs = cs;
  const rtl = onOff(child(rPr, 'w', 'rtl'));
  if (rtl !== undefined) p.rtl = rtl;
  return p;
}

/** Later levels override earlier ones property by property. */
export function mergeProps(base: RunProps, over: RunProps): RunProps {
  return { ...base, ...over };
}

export type TableCondition =
  | 'wholeTable'
  | 'band1Vert'
  | 'band2Vert'
  | 'band1Horz'
  | 'band2Horz'
  | 'firstCol'
  | 'lastCol'
  | 'firstRow'
  | 'lastRow'
  | 'neCell'
  | 'nwCell'
  | 'seCell'
  | 'swCell';

/** Application order of conditional table formatting (later wins). */
export const TABLE_CONDITIONS: readonly TableCondition[] = [
  'wholeTable',
  'band1Vert',
  'band2Vert',
  'band1Horz',
  'band2Horz',
  'firstCol',
  'lastCol',
  'firstRow',
  'lastRow',
  'neCell',
  'nwCell',
  'seCell',
  'swCell',
];

interface CondFormat {
  rPr: RunProps;
  pPr: ParaProps;
  shd?: Fill;
}

export interface TableStyle {
  id: string;
  rPr: RunProps;
  pPr: ParaProps;
  /** table-level shading behind all cells */
  tblShd?: Fill;
  /** default cell shading */
  tcShd?: Fill;
  rowBand: number;
  colBand: number;
  cond: ReadonlyMap<TableCondition, CondFormat>;
}

interface StyleDef {
  id: string;
  type: string;
  basedOn?: string;
  isDefault: boolean;
  el: Element;
}

export interface StyleChain {
  id: string;
  rPr: RunProps;
  pPr: ParaProps;
  /** style in the chain that set w:vanish on (provenance for evidence) */
  vanishStyle?: string;
  pShd?: Fill;
}

const MAX_CHAIN = 32;

export class StyleSheet {
  readonly docDefaults: RunProps;
  readonly paraDefaults: ParaProps;
  readonly defaultParagraphStyle?: string;
  readonly defaultCharacterStyle?: string;
  readonly defaultTableStyle?: string;
  private readonly defs = new Map<string, StyleDef>();
  private readonly chains = new Map<string, StyleChain>();
  private readonly tables = new Map<string, TableStyle | null>();

  constructor(
    styles: Document | null,
    private readonly theme: Theme,
  ) {
    const root = styles?.documentElement;
    const defaults = child(root ?? undefined, 'w', 'docDefaults');
    this.docDefaults = parseRunProps(child(child(defaults, 'w', 'rPrDefault'), 'w', 'rPr'), theme);
    this.paraDefaults = parseParaProps(child(child(defaults, 'w', 'pPrDefault'), 'w', 'pPr'));
    if (!root) return;
    for (const el of childrenNamed(root, 'w', 'style')) {
      const id = attr(el, 'w', 'styleId');
      if (!id || this.defs.has(id)) continue;
      const type = attr(el, 'w', 'type') ?? 'paragraph';
      const isDefault = isOn(attr(el, 'w', 'default'));
      const basedOn = attr(child(el, 'w', 'basedOn'), 'w', 'val');
      this.defs.set(id, { id, type, isDefault, el, ...(basedOn ? { basedOn } : {}) });
      if (isDefault) {
        if (type === 'paragraph') this.defaultParagraphStyle ??= id;
        else if (type === 'character') this.defaultCharacterStyle ??= id;
        else if (type === 'table') this.defaultTableStyle ??= id;
      }
    }
  }

  private lineage(id: string): StyleDef[] {
    const out: StyleDef[] = [];
    const seen = new Set<string>();
    let cur: string | undefined = id;
    while (cur && !seen.has(cur) && out.length < MAX_CHAIN) {
      seen.add(cur);
      const def = this.defs.get(cur);
      if (!def) break;
      out.unshift(def);
      cur = def.basedOn;
    }
    return out;
  }

  /** Paragraph or character style with its basedOn chain merged (ancestors first). */
  chain(id: string | undefined): StyleChain | undefined {
    if (!id) return undefined;
    const cached = this.chains.get(id);
    if (cached) return cached;
    const result: StyleChain = { id, rPr: {}, pPr: {} };
    for (const def of this.lineage(id)) {
      const rPr = parseRunProps(child(def.el, 'w', 'rPr'), this.theme);
      result.rPr = mergeProps(result.rPr, rPr);
      if (rPr.vanish === true) result.vanishStyle = def.id;
      const pPr = child(def.el, 'w', 'pPr');
      result.pPr = { ...result.pPr, ...parseParaProps(pPr) };
      const shd = parseShd(child(pPr, 'w', 'shd'), this.theme);
      if (shd) result.pShd = shd;
    }
    if (!result.rPr.vanish) delete result.vanishStyle;
    this.chains.set(id, result);
    return result;
  }

  tableStyle(id: string | undefined): TableStyle | undefined {
    if (!id) return undefined;
    const cached = this.tables.get(id);
    if (cached !== undefined) return cached ?? undefined;
    const lineage = this.lineage(id);
    if (lineage.length === 0) {
      this.tables.set(id, null);
      return undefined;
    }
    let rPr: RunProps = {};
    let pPr: ParaProps = {};
    let tblShd: Fill | undefined;
    let tcShd: Fill | undefined;
    let rowBand = 1;
    let colBand = 1;
    const cond = new Map<TableCondition, CondFormat>();
    for (const def of lineage) {
      rPr = mergeProps(rPr, parseRunProps(child(def.el, 'w', 'rPr'), this.theme));
      pPr = { ...pPr, ...parseParaProps(child(def.el, 'w', 'pPr')) };
      const tblPr = child(def.el, 'w', 'tblPr');
      tblShd = parseShd(child(tblPr, 'w', 'shd'), this.theme) ?? tblShd;
      tcShd = parseShd(child(child(def.el, 'w', 'tcPr'), 'w', 'shd'), this.theme) ?? tcShd;
      rowBand = intAttr(child(tblPr, 'w', 'tblStyleRowBandSize'), 'w', 'val') ?? rowBand;
      colBand = intAttr(child(tblPr, 'w', 'tblStyleColBandSize'), 'w', 'val') ?? colBand;
      for (const sp of childrenNamed(def.el, 'w', 'tblStylePr')) {
        const type = attr(sp, 'w', 'type') as TableCondition | undefined;
        if (!type || !TABLE_CONDITIONS.includes(type)) continue;
        const prev = cond.get(type) ?? { rPr: {}, pPr: {} };
        const shd = parseShd(child(child(sp, 'w', 'tcPr'), 'w', 'shd'), this.theme);
        const next: CondFormat = {
          rPr: mergeProps(prev.rPr, parseRunProps(child(sp, 'w', 'rPr'), this.theme)),
          pPr: { ...prev.pPr, ...parseParaProps(child(sp, 'w', 'pPr')) },
        };
        const merged = shd ?? prev.shd;
        if (merged) next.shd = merged;
        cond.set(type, next);
      }
    }
    const style: TableStyle = {
      id,
      rPr,
      pPr,
      rowBand: Math.max(1, rowBand),
      colBand: Math.max(1, colBand),
      cond,
      ...(tblShd ? { tblShd } : {}),
      ...(tcShd ? { tcShd } : {}),
    };
    this.tables.set(id, style);
    return style;
  }

  /** Paragraph layout: direct > paragraph style > table style > document defaults, attribute by attribute. */
  effectivePara(input: {
    table?: ParaProps | undefined;
    pStyle?: string | undefined;
    direct: ParaProps;
  }): ParaProps {
    return {
      ...this.paraDefaults,
      ...input.table,
      ...this.chain(input.pStyle)?.pPr,
      ...input.direct,
    };
  }

  /**
   * Resolves a run. Non-toggle properties: direct > character style > paragraph style > table style >
   * document defaults. w:vanish is a toggle property (ECMA-376 §17.7.3): each style level that turns it on
   * flips the inherited value; direct formatting is absolute.
   */
  effective(input: {
    table?: { id: string; rPr: RunProps };
    pStyle?: string;
    rStyle?: string;
    direct: RunProps;
  }): EffectiveRun {
    const pChain = this.chain(input.pStyle);
    const rChain = this.chain(input.rStyle);
    const levels: Array<{ id: string; rPr: RunProps; vanishStyle?: string }> = [];
    if (input.table) levels.push(input.table);
    if (pChain) levels.push(pChain);
    if (rChain && rChain.id !== pChain?.id) levels.push(rChain);
    let merged = this.docDefaults;
    for (const l of levels) merged = mergeProps(merged, l.rPr);
    merged = mergeProps(merged, input.direct);

    let vanish = this.docDefaults.vanish === true;
    let vanishVia: string | undefined = vanish ? 'docDefaults' : undefined;
    for (const l of levels) {
      if (l.rPr.vanish === true) {
        vanish = !vanish;
        vanishVia = vanish ? (l.vanishStyle ?? l.id) : undefined;
      }
    }
    if (input.direct.vanish !== undefined) {
      vanish = input.direct.vanish;
      vanishVia = vanish ? 'direct' : undefined;
    }

    const complex = merged.cs === true || merged.rtl === true;
    const size = complex ? (merged.szCs ?? merged.sz) : merged.sz;
    const out: EffectiveRun = {
      vanish,
      specVanish: merged.specVanish === true,
      paint: merged.textFill ?? merged.color ?? { kind: 'auto' },
      sizeHalfPt: size ?? DEFAULT_SIZE_HALF_PT,
      sizeElement: complex && merged.szCs !== undefined ? 'w:szCs' : 'w:sz',
      scalePct: merged.w ?? 100,
      gapPt: merged.gapPt ?? 0,
    };
    if (vanishVia) out.vanishVia = vanishVia;
    if (merged.textOutline) out.outline = merged.textOutline;
    if (merged.shd) out.shd = merged.shd;
    if (merged.highlight) out.highlight = merged.highlight;
    return out;
  }
}
