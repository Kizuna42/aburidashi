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
  shd?: Fill;
  highlight?: Fill;
  cs?: boolean;
  rtl?: boolean;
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

/** ST_HpsMeasure: half-points, or a universal measure such as '1.5pt'. */
function halfPoints(value: string | undefined): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(pt|pc|pi|in|cm|mm)?\s*$/.exec(value ?? '');
  if (!m) return undefined;
  const n = Number(m[1]);
  return m[2] ? n * 2 * (POINTS_PER_UNIT[m[2]] ?? 1) : n;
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
  shd?: Fill;
}

export interface TableStyle {
  id: string;
  rPr: RunProps;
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
  /** style in the chain that set w:vanish on (provenance for evidence) */
  vanishStyle?: string;
  pShd?: Fill;
}

const MAX_CHAIN = 32;

export class StyleSheet {
  readonly docDefaults: RunProps;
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
    const rPrDefault = child(child(root ?? undefined, 'w', 'docDefaults'), 'w', 'rPrDefault');
    this.docDefaults = parseRunProps(child(rPrDefault, 'w', 'rPr'), theme);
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
    const result: StyleChain = { id, rPr: {} };
    for (const def of this.lineage(id)) {
      const rPr = parseRunProps(child(def.el, 'w', 'rPr'), this.theme);
      result.rPr = mergeProps(result.rPr, rPr);
      if (rPr.vanish === true) result.vanishStyle = def.id;
      const shd = parseShd(child(child(def.el, 'w', 'pPr'), 'w', 'shd'), this.theme);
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
    let tblShd: Fill | undefined;
    let tcShd: Fill | undefined;
    let rowBand = 1;
    let colBand = 1;
    const cond = new Map<TableCondition, CondFormat>();
    for (const def of lineage) {
      rPr = mergeProps(rPr, parseRunProps(child(def.el, 'w', 'rPr'), this.theme));
      const tblPr = child(def.el, 'w', 'tblPr');
      tblShd = parseShd(child(tblPr, 'w', 'shd'), this.theme) ?? tblShd;
      tcShd = parseShd(child(child(def.el, 'w', 'tcPr'), 'w', 'shd'), this.theme) ?? tcShd;
      rowBand = intAttr(child(tblPr, 'w', 'tblStyleRowBandSize'), 'w', 'val') ?? rowBand;
      colBand = intAttr(child(tblPr, 'w', 'tblStyleColBandSize'), 'w', 'val') ?? colBand;
      for (const sp of childrenNamed(def.el, 'w', 'tblStylePr')) {
        const type = attr(sp, 'w', 'type') as TableCondition | undefined;
        if (!type || !TABLE_CONDITIONS.includes(type)) continue;
        const prev = cond.get(type) ?? { rPr: {} };
        const shd = parseShd(child(child(sp, 'w', 'tcPr'), 'w', 'shd'), this.theme);
        const next: CondFormat = {
          rPr: mergeProps(prev.rPr, parseRunProps(child(sp, 'w', 'rPr'), this.theme)),
        };
        const merged = shd ?? prev.shd;
        if (merged) next.shd = merged;
        cond.set(type, next);
      }
    }
    const style: TableStyle = {
      id,
      rPr,
      rowBand: Math.max(1, rowBand),
      colBand: Math.max(1, colBand),
      cond,
      ...(tblShd ? { tblShd } : {}),
      ...(tcShd ? { tcShd } : {}),
    };
    this.tables.set(id, style);
    return style;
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
    };
    if (vanishVia) out.vanishVia = vanishVia;
    if (merged.textOutline) out.outline = merged.textOutline;
    if (merged.shd) out.shd = merged.shd;
    if (merged.highlight) out.highlight = merged.highlight;
    return out;
  }
}
