import { append } from '../append';
import { matchPhrases } from '../phrases';
import type { Evidence, Hiddenness } from '../types';
import { blend, contrastRatio, NAMED_COLORS, parseHex, type Rgb, toHex, WHITE } from './color';
import {
  type EffectiveRun,
  type Fill,
  mergeProps,
  type Paint,
  type ParaProps,
  parseParaProps,
  parseRunProps,
  parseShd,
  type RunProps,
  type StyleSheet,
  TABLE_CONDITIONS,
  type TableCondition,
  type TableStyle,
  themedColor,
  twipsToPt,
} from './styles';
import { fillColor, type Theme } from './theme';
import {
  attr,
  child,
  childrenNamed,
  type Element,
  elements,
  inNs,
  intAttr,
  isEl,
  isOn,
} from './xml';

export type HiddenTechnique =
  'docx-vanish' | 'docx-same-color' | 'docx-tiny' | 'off-page' | 'metadata';

export interface HiddenRun {
  technique: HiddenTechnique;
  hiddenness: Hiddenness;
  evidence: Evidence[];
}

/** A run's text as extracted, with the reason a human would not see it (if any). */
export interface RunText {
  text: string;
  hidden?: HiddenRun;
}

export interface Para {
  runs: RunText[];
}

/** Per-document settings shared by every walk. */
export interface WalkEnv {
  sheet: StyleSheet;
  theme: Theme;
  /** Page colour: the bottom background layer of body, header and footer text. */
  page: Fill;
  /** Fills of graphics drawn behind the text (pictures are 'unknown'); text over the page may sit on them. */
  behindFills: readonly Fill[];
  /** Font size below which text counts as tiny, in half-points. */
  minHalfPt: number;
  /** Font size of the document's default paragraph style, in half-points. */
  bodyHalfPt: number;
  minContrast: number;
  /** Largest left margin and largest page width of any section, in points. */
  leftRoomPt: number;
  pageWidthPt: number;
}

interface Ctx {
  env: WalkEnv;
  /** Background layers above the page, bottom → top (shape fills, table and cell shading). */
  layers: readonly Fill[];
  table?: { id: string; rPr: RunProps; pPr: ParaProps } | undefined;
  /** Height of the table row around the text when it is fixed (w:hRule="exact"), in points; the smallest if nested. */
  rowPt?: number | undefined;
  /** In a table cell or a text box, whose left edge may be anywhere on the page. */
  nested?: boolean;
  /** Content of a text box anchored in a hidden run. */
  forcedVanish: boolean;
  /** Content of a text box placed off the page or drawn at (almost) zero size. */
  boxHidden?: HiddenRun | undefined;
}

interface ParaCtx extends Ctx {
  pStyle?: string | undefined;
  pShd?: Fill | undefined;
  layout: ParaProps;
  /**
   * Upper estimate of the length of the paragraph's text on one line, in points, without the white space that follows it so
   * far, whether that has a tab, and whether the text has a line break.
   */
  extent: { pt: number; blankPt: number; tab: boolean; lines: boolean };
  /** Field instructions (w:instrText) seen in this paragraph, flushed at its end. */
  field?: { text: string };
}

/** Character scale (w:w) below which glyphs collapse into a sliver. */
const MIN_SCALE_PCT = 10;
/** Type below this size (half-points) is tiny when it is also under TINY_REL of the body size, as in PDF. */
const TINY_ABS_HALF_PT = 6;
const TINY_REL = 0.3;
/**
 * A line or a row fixed to less than this share of the font size cuts every glyph down to a sliver. Lines set tighter
 * than their type (0.7 and up) are ordinary in headings.
 */
const MIN_VISIBLE_HEIGHT = 0.25;
/** Contrast below which low-contrast text counts as provably invisible. */
const CERTAIN_CONTRAST = 1.1;

const SKIP = new Set([
  'pPr',
  'rPr',
  'sectPr',
  'del',
  'moveFrom',
  'tblPr',
  'tblGrid',
  'trPr',
  'tcPr',
  'tblPrEx',
  'sdtPr',
  'sdtEndPr',
  'customXmlPr',
  'smartTagPr',
]);

const VML_SHAPES = new Set(['shape', 'rect', 'roundrect', 'oval', 'polyline', 'arc', 'curve']);
/** Columns one cell may span. Word stops at 63; without a limit two cells can end up in the same column. */
const MAX_GRID_SPAN = 1000;
/** EMU per point (DrawingML lengths). */
const EMU_PER_PT = 12_700;
/** A text box at most this big (points) on a side shows nothing readable. */
const ZERO_BOX_PT = 1;
/** Offsets beyond this many points are off any page (A0 is about 3370 pt long). */
const FAR_OFFSET_PT = 4000;
/** Colours behind the text that each faint run is compared with; more than these count as unknown. */
const MAX_BEHIND_FILLS = 64;
/** Unpainted branches compared with the whole painted text; Word writes one or two. */
const MAX_COMPARED_BRANCHES = 8;
/** mc:AlternateContent nested deeper than this is not compared: each level would read all the text below again. */
const MAX_COMPARED_NESTING = 8;
/** Non-rendered text (alt text, tooltips, field codes) longer than this is reported without phrases. */
const LONG_NONRENDERED = 200;

function skipped(el: Element): boolean {
  return inNs(el, 'w') && SKIP.has(el.localName ?? '');
}

/** mc:AlternateContent → the branch a current Word renders (first Choice, else Fallback). */
function chosenBranch(el: Element): Element | undefined {
  return child(el, 'mc', 'Choice') ?? child(el, 'mc', 'Fallback');
}

const squash = (s: string): string => s.replace(/\s+/gu, '');

/** Whether more than MAX_COMPARED_NESTING mc:AlternateContent elements surround this one. */
function deeplyNested(ac: Element): boolean {
  let around = 0;
  for (let p = ac.parentNode; p; p = p.parentNode) {
    if (isEl(p, 'mc', 'AlternateContent') && ++around > MAX_COMPARED_NESTING) return true;
  }
  return false;
}

/**
 * Reads mc:AlternateContent. Word paints one branch, but extractors may read another (mammoth takes the
 * Fallback), so text that only an unpainted branch has is returned as hidden paragraphs after the painted ones.
 * Usually the branches hold the same text (a DrawingML shape and its VML twin) and there is nothing to add. Past
 * the limits on the comparison, which no real document reaches, text is reported rather than compared.
 */
function alternate(
  ac: Element,
  read: (branch: Element, chosen: boolean) => Para[],
): { shown: Para[]; extra: Para[] } {
  const chosen = chosenBranch(ac);
  const shown = chosen ? read(chosen, true) : [];
  const extra: Para[] = [];
  const known = new Set<string>();
  let all = '';
  const learn = (paras: readonly Para[]): void => {
    for (const p of paras) {
      const text = squash(p.runs.map((r) => r.text).join(''));
      known.add(text);
      all += text;
    }
  };
  const compare = !deeplyNested(ac);
  if (compare) learn(shown);
  let compared = 0;
  for (const branch of elements(ac)) {
    if (branch === chosen || !(isEl(branch, 'mc', 'Choice') || isEl(branch, 'mc', 'Fallback')))
      continue;
    const texts = read(branch, false)
      .map((p) =>
        p.runs
          .map((r) => r.text)
          .join('')
          .trim(),
      )
      .filter((t) => t !== '' && !known.has(squash(t)));
    if (texts.length === 0) continue;
    // The same text may only be split into paragraphs differently.
    if (compared++ < MAX_COMPARED_BRANCHES && all.includes(squash(texts.join('')))) continue;
    const evidence = [xmlEvidence(`mc:${branch.localName}`, 'text')];
    const lacking = texts.map(
      (text): Para => ({
        runs: [{ text, hidden: { technique: 'docx-vanish', hiddenness: 'likely', evidence } }],
      }),
    );
    if (compare) learn(lacking);
    append(extra, lacking);
  }
  return { shown, extra };
}

export function newContext(env: WalkEnv): Ctx {
  return { env, layers: [], forcedVanish: false };
}

/** Block-level content (body, header, cell, text box, comment, footnote) → paragraphs in reading order. */
export function walkBlock(el: Element, ctx: Ctx, out: Para[]): void {
  for (const c of elements(el)) {
    if (isEl(c, 'w', 'p')) paragraph(c, ctx, out);
    else if (isEl(c, 'w', 'tbl')) table(c, ctx, out);
    else if (isEl(c, 'mc', 'AlternateContent')) {
      // Text placed directly in a branch becomes a paragraph of its own.
      const pctx = paragraphContext(undefined, ctx);
      const para: Para = { runs: [] };
      const deferred: Para[] = [];
      alternateContent(c, runFormat(undefined, pctx), pctx, para.runs, deferred);
      nonRendered(para.runs, pctx.field?.text.trim() ?? '', 'w:instrText');
      if (para.runs.length > 0) out.push(para);
      append(out, deferred);
    } else if (!skipped(c)) walkBlock(c, ctx, out);
  }
}

function paragraphContext(pPr: Element | undefined, ctx: Ctx): ParaCtx {
  const { sheet, theme } = ctx.env;
  const pStyle = attr(child(pPr, 'w', 'pStyle'), 'w', 'val') ?? sheet.defaultParagraphStyle;
  const pShd = parseShd(child(pPr, 'w', 'shd'), theme) ?? sheet.chain(pStyle)?.pShd;
  const direct = parseParaProps(pPr);
  const layout = sheet.effectivePara({ table: ctx.table?.pPr, pStyle, direct });
  // The numbering definition sets the indent of a list item, unless the paragraph itself does.
  const list = attr(child(child(pPr, 'w', 'numPr'), 'w', 'numId'), 'w', 'val');
  if (list !== undefined && list.trim() !== '0') {
    if (direct.leftPt === undefined) delete layout.leftPt;
    if (direct.leftChars === undefined) delete layout.leftChars;
  }
  const extent = { pt: 0, blankPt: 0, tab: false, lines: false };
  return { ...ctx, pStyle, pShd, layout, extent, field: { text: '' } };
}

function paragraph(p: Element, ctx: Ctx, out: Para[]): void {
  const pctx = paragraphContext(child(p, 'w', 'pPr'), ctx);
  const para: Para = { runs: [] };
  const deferred: Para[] = [];
  inline(p, pctx, para.runs, deferred);
  const off = leftOfPage(pctx);
  if (off) {
    para.runs = para.runs.map((r) => (r.hidden || !/\S/u.test(r.text) ? r : { ...r, hidden: off }));
  }
  nonRendered(para.runs, pctx.field?.text.trim() ?? '', 'w:instrText');
  out.push(para);
  append(out, deferred);
}

/** Characters no wider than 0.72 em, also in wide bold type such as DejaVu Sans Bold; W and @ take up to 1.1 em. */
const NARROW = /[a-ln-vx-z0-9\s.,:;!'"()-]/;

/** Adds the text of a run to the estimated length of the paragraph. A tab before more text may reach any tab stop. */
function extend(extent: ParaCtx['extent'], text: string, { emPt, gapPt }: RunFormat): void {
  for (const ch of text) {
    const width = (NARROW.test(ch) ? 0.72 : 1.1) * emPt + Math.max(0, gapPt);
    if (ch === '\n') extent.lines = true;
    if (ch === '\t') extent.tab = true;
    else if (/\s/u.test(ch)) extent.blankPt += width;
    else {
      extent.pt += extent.tab ? Number.POSITIVE_INFINITY : extent.blankPt + width;
      extent.blankPt = 0;
    }
  }
}

/** An indent in points; one in characters counts the size of the body text for each. */
function indentPt(
  pt: number | undefined,
  chars: number | undefined,
  env: WalkEnv,
): number | undefined {
  return chars ? (chars * env.bodyHalfPt) / 2 : pt;
}

/**
 * A negative indent (w:ind) that ends the text before the left edge of the page. The text starts at the indent, so it is
 * out of sight when even a generous estimate of its length does not reach the page. Other alignments start elsewhere.
 */
function leftOfPage(pctx: ParaCtx): HiddenRun | undefined {
  const { env, layout, extent } = pctx;
  if (layout.bidi || layout.framed) return undefined;
  if (!['left', 'start', 'both'].includes(layout.align ?? 'left')) return undefined;
  const left = indentPt(layout.leftPt, layout.leftChars, env) ?? 0;
  const first = indentPt(layout.firstPt, layout.firstChars, env) ?? 0;
  // Text that ends left of the page fills no line, so all of it is on the first one, unless there are line breaks.
  const start = left + (extent.lines ? Math.max(0, first) : first);
  const room = env.leftRoomPt + (pctx.nested ? env.pageWidthPt : 0);
  if (start + extent.pt > -room) return undefined;
  return {
    technique: 'off-page',
    hiddenness: 'likely',
    evidence: [xmlEvidence('w:ind', `${round2(start)}pt`)],
  };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

function inline(el: Element, pctx: ParaCtx, runs: RunText[], deferred: Para[]): void {
  for (const c of elements(el)) inlineElement(c, pctx, runs, deferred);
}

function inlineElement(c: Element, pctx: ParaCtx, runs: RunText[], deferred: Para[]): void {
  if (isEl(c, 'w', 'r') || isEl(c, 'm', 'r')) run(c, pctx, runs, deferred);
  else if (isEl(c, 'w', 'hyperlink')) {
    inline(c, pctx, runs, deferred);
    nonRendered(runs, attr(c, 'w', 'tooltip')?.trim() ?? '', 'w:tooltip');
  } else if (isEl(c, 'w', 'p')) paragraph(c, pctx, deferred);
  else if (isEl(c, 'w', 'tbl')) table(c, pctx, deferred);
  else if (isEl(c, 'mc', 'AlternateContent')) {
    alternateContent(c, runFormat(undefined, pctx), pctx, runs, deferred);
  } else if (!skipped(c)) inline(c, pctx, runs, deferred);
}

/** How a run's text is painted: why it is hidden, if it is, and whether objects in it vanish with it. */
interface RunFormat {
  hidden: HiddenRun | undefined;
  vanish: boolean;
  /** Width of an em and extra space after each character, in points. */
  emPt: number;
  gapPt: number;
}

function runFormat(rPr: Element | undefined, pctx: ParaCtx): RunFormat {
  const { sheet, theme } = pctx.env;
  const direct = parseRunProps(rPr, theme);
  const rStyle = attr(child(rPr, 'w', 'rStyle'), 'w', 'val') ?? sheet.defaultCharacterStyle;
  const eff = sheet.effective({ table: pctx.table, pStyle: pctx.pStyle, rStyle, direct });
  return {
    hidden: classify(eff, pctx),
    vanish: pctx.forcedVanish || eff.vanish,
    emPt: ((eff.sizeHalfPt / 2) * eff.scalePct) / 100,
    gapPt: eff.gapPt,
  };
}

/** Text of an mc:AlternateContent met in block, inline or run content; fmt formats text without a run. */
function alternateContent(
  ac: Element,
  fmt: RunFormat,
  pctx: ParaCtx,
  runs: RunText[],
  deferred: Para[],
): void {
  const { shown, extra } = alternate(ac, (branch, chosen) => {
    const own: Para = { runs: [] };
    const rest: Para[] = [];
    // Field codes of a branch Word does not paint are no text of the document.
    const branchCtx = chosen ? pctx : { ...pctx, field: undefined };
    runContent(elements(branch), fmt, branchCtx, own.runs, rest, true);
    return [own, ...rest];
  });
  append(runs, shown[0]?.runs ?? []);
  append(deferred, shown.slice(1));
  append(deferred, extra);
}

function run(r: Element, pctx: ParaCtx, runs: RunText[], deferred: Para[]): void {
  runContent(elements(r), runFormat(child(r, 'w', 'rPr'), pctx), pctx, runs, deferred, false);
}

/** Character (hex code) of w:sym or w16se:symEx. */
function symbol(hex: string | undefined): string {
  const code = Number.parseInt(hex ?? '', 16);
  if (!(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) return '';
  return String.fromCodePoint(code);
}

/**
 * The children of a run. With `branch` they are the children of an mc:Choice or mc:Fallback, which may hold run
 * content, whole runs or paragraphs, whatever surrounds the mc:AlternateContent.
 */
function runContent(
  items: readonly Element[],
  fmt: RunFormat,
  pctx: ParaCtx,
  runs: RunText[],
  deferred: Para[],
  branch: boolean,
): void {
  const { hidden, vanish } = fmt;
  let text = '';
  const flush = (): void => {
    if (text) {
      runs.push(hidden ? { text, hidden } : { text });
      extend(pctx.extent, text, fmt);
    }
    text = '';
  };
  for (const c of items) {
    if (isEl(c, 'w', 't') || isEl(c, 'm', 't')) {
      text += c.textContent ?? '';
    } else if (isEl(c, 'w16se', 'symEx')) {
      text += symbol(attr(c, 'w16se', 'char'));
    } else if (isEl(c, 'mc', 'AlternateContent')) {
      flush();
      alternateContent(c, fmt, pctx, runs, deferred);
    } else if (inNs(c, 'w')) {
      switch (c.localName) {
        case 'tab':
        case 'ptab':
          text += '\t';
          break;
        case 'br':
        case 'cr':
          text += '\n';
          break;
        case 'noBreakHyphen':
          text += '-';
          break;
        case 'sym':
          text += symbol(attr(c, 'w', 'char'));
          break;
        case 'ruby':
          flush();
          ruby(c, pctx, runs, deferred);
          break;
        case 'instrText':
          if (pctx.field) pctx.field.text += c.textContent ?? '';
          break;
        case 'drawing':
        case 'pict':
        case 'object':
          textBoxes(elements(c), pctx, deferred, vanish);
          flush();
          // A picture in the line moves the text behind it by its width.
          pctx.extent.pt = Number.POSITIVE_INFINITY;
          altTexts(c, runs);
          break;
        default:
          if (!branch || skipped(c)) break;
          flush();
          inlineElement(c, pctx, runs, deferred);
      }
    } else if (branch) {
      flush();
      if (inNs(c, 'm')) inlineElement(c, pctx, runs, deferred);
      else textBoxes([c], pctx, deferred, vanish);
    }
  }
  flush();
}

/** Ruby: base text, then the reading in full-width parentheses (as most text exports do). */
function ruby(el: Element, pctx: ParaCtx, runs: RunText[], deferred: Para[]): void {
  const base = child(el, 'w', 'rubyBase');
  if (base) inline(base, pctx, runs, deferred);
  const rt = child(el, 'w', 'rt');
  if (!rt) return;
  const reading: RunText[] = [];
  inline(rt, pctx, reading, deferred);
  if (reading.length === 0) return;
  runs.push({ text: '（' });
  append(runs, reading);
  runs.push({ text: '）' });
}

/** Text boxes inside drawings / VML: their paragraphs follow the anchoring paragraph. */
function textBoxes(
  nodes: readonly Element[],
  pctx: ParaCtx,
  deferred: Para[],
  vanish: boolean,
): void {
  const { env } = pctx;
  const visit = (
    items: readonly Element[],
    layers: readonly Fill[],
    box: HiddenRun | undefined,
    out: Para[],
  ): void => {
    for (const c of items) {
      if (isEl(c, 'mc', 'AlternateContent')) {
        const { shown, extra } = alternate(c, (branch) => readBranch(branch, layers, box));
        append(out, shown);
        append(out, extra);
      } else if (isEl(c, 'wp', 'anchor') || isEl(c, 'wp', 'inline')) {
        visit(elements(c), layers, box ?? drawingPlacement(c), out);
      } else if (isEl(c, 'wps', 'wsp')) {
        visit(elements(c), [...layers, shapeFill(c, env.theme)], box, out);
      } else if (isVmlShape(c)) {
        visit(elements(c), [...layers, vmlFill(c)], box ?? vmlPlacement(c), out);
      } else if (isEl(c, 'w', 'txbxContent')) {
        walkBlock(c, { env, layers, nested: true, forcedVanish: vanish, boxHidden: box }, out);
      } else visit(elements(c), layers, box, out);
    }
  };
  /** A branch inside a drawing: more shapes, or text without a text box around it. */
  const readBranch = (
    branch: Element,
    layers: readonly Fill[],
    box: HiddenRun | undefined,
  ): Para[] => {
    const own: Para = { runs: [] };
    const out: Para[] = [];
    const ctx = paragraphContext(undefined, { env, layers, forcedVanish: vanish, boxHidden: box });
    const fmt = runFormat(undefined, ctx);
    for (const c of elements(branch)) {
      if (inNs(c, 'w') && c.localName !== 'txbxContent')
        runContent([c], fmt, ctx, own.runs, out, true);
      else visit([c], layers, box, out);
    }
    return own.runs.length > 0 ? [own, ...out] : out;
  };
  visit(nodes, [], pctx.boxHidden, deferred);
}

const xmlEvidence = (element: string, value: string | number): Evidence => ({
  method: 'xml',
  metrics: { element, value },
});

/**
 * DrawingML placement that no reader sees: an extent of (almost) zero (wp:extent cx/cy), or an anchor
 * offset (wp:positionH / wp:positionV posOffset) that puts the whole box off any page.
 */
function drawingPlacement(drawing: Element): HiddenRun | undefined {
  const extent = child(drawing, 'wp', 'extent');
  const cx = intAttr(extent, null, 'cx');
  const cy = intAttr(extent, null, 'cy');
  if (
    (cx !== undefined && cx / EMU_PER_PT <= ZERO_BOX_PT) ||
    (cy !== undefined && cy / EMU_PER_PT <= ZERO_BOX_PT)
  ) {
    return {
      technique: 'docx-tiny',
      hiddenness: 'likely',
      evidence: [xmlEvidence('wp:extent', `${cx ?? '?'}x${cy ?? '?'}`)],
    };
  }
  if (!isEl(drawing, 'wp', 'anchor')) return undefined;
  for (const [axis, size] of [
    ['positionH', cx],
    ['positionV', cy],
  ] as const) {
    const pos = child(drawing, 'wp', axis);
    const raw = child(pos, 'wp', 'posOffset')?.textContent?.trim();
    if (!raw || !/^-?\d+$/.test(raw)) continue;
    const offPt = Number(raw) / EMU_PER_PT;
    const endPt = offPt + (size ?? 0) / EMU_PER_PT;
    if (endPt <= -ZERO_BOX_PT || offPt >= FAR_OFFSET_PT) {
      return {
        technique: 'off-page',
        hiddenness: 'likely',
        evidence: [xmlEvidence(`wp:${axis}`, Number(raw))],
      };
    }
  }
  return undefined;
}

/** VML style lengths in points ('12pt', '-9999px', '2in', '0'). */
function vmlLength(style: string, prop: string): number | undefined {
  const m = new RegExp(
    `(?:^|;)\\s*${prop}\\s*:\\s*(-?[\\d.]+)\\s*(pt|px|in|cm|mm|pc|em)?`,
    'i',
  ).exec(style);
  if (!m) return undefined;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return undefined;
  const unit = (m[2] ?? 'px').toLowerCase();
  const factor: Record<string, number> = {
    pt: 1,
    px: 0.75,
    in: 72,
    cm: 72 / 2.54,
    mm: 72 / 25.4,
    pc: 12,
    em: 12,
  };
  return v * (factor[unit] ?? 1);
}

/** The same for a VML shape's inline style (width/height ≈ 0, left/top/margins far off the page). */
function vmlPlacement(shape: Element): HiddenRun | undefined {
  const style = attr(shape, null, 'style') ?? '';
  for (const prop of ['width', 'height']) {
    const v = vmlLength(style, prop);
    if (v !== undefined && v <= ZERO_BOX_PT) {
      return {
        technique: 'docx-tiny',
        hiddenness: 'likely',
        evidence: [xmlEvidence(`v:${prop}`, v)],
      };
    }
  }
  const width = vmlLength(style, 'width') ?? 0;
  const height = vmlLength(style, 'height') ?? 0;
  for (const prop of ['margin-left', 'left', 'margin-top', 'top']) {
    const v = vmlLength(style, prop);
    if (v === undefined) continue;
    const size = prop.endsWith('left') ? width : height;
    if (v + size <= -ZERO_BOX_PT || v >= FAR_OFFSET_PT) {
      return {
        technique: 'off-page',
        hiddenness: 'likely',
        evidence: [xmlEvidence(`v:${prop}`, v)],
      };
    }
  }
  return undefined;
}

/**
 * Text Word never paints but text pipelines hand to a model: picture alt text (wp:docPr descr / title, which
 * mammoth and markitdown emit), hyperlink tooltips and field instructions. Added as a hidden 'metadata' run
 * only when it reads as an instruction or is unusually long, like document properties.
 */
function nonRendered(runs: RunText[], value: string, element: string): void {
  if (!value) return;
  if (matchPhrases(value).length === 0 && [...value].length <= LONG_NONRENDERED) return;
  runs.push(
    { text: ' ' },
    {
      text: value,
      hidden: {
        technique: 'metadata',
        hiddenness: 'possible',
        evidence: [xmlEvidence(element, 'text')],
      },
    },
    { text: ' ' },
  );
}

/** Alt text of a drawing. The content of its text boxes is read on its own, drawings in it included. */
function altTexts(drawing: Element, runs: RunText[]): void {
  const seen = new Set<string>();
  const visit = (el: Element): void => {
    for (const c of elements(el)) {
      if (isEl(c, 'wp', 'docPr')) {
        for (const name of ['descr', 'title']) {
          const v = attr(c, null, name)?.trim();
          if (v && !seen.has(v)) {
            seen.add(v);
            nonRendered(runs, v, `wp:docPr@${name}`);
          }
        }
      } else if (!isEl(c, 'w', 'txbxContent')) visit(c);
    }
  };
  visit(drawing);
}

function isVmlShape(el: Element): boolean {
  return inNs(el, 'v') && VML_SHAPES.has(el.localName ?? '');
}

/** DrawingML shape fill: explicit spPr fill, else the theme fill referenced by wps:style. */
function shapeFill(wsp: Element, theme: Theme): Fill {
  const spPr = child(wsp, 'wps', 'spPr');
  for (const c of spPr ? elements(spPr) : []) {
    if (!inNs(c, 'a')) continue;
    switch (c.localName) {
      case 'noFill':
        return { kind: 'none' };
      case 'solidFill': {
        const col = fillColor(c, theme);
        return col
          ? { kind: 'rgb', rgb: col.rgb, alpha: col.alpha, element: 'a:solidFill' }
          : { kind: 'unknown', element: 'a:solidFill' };
      }
      case 'gradFill':
      case 'blipFill':
      case 'pattFill':
      case 'grpFill':
        return { kind: 'unknown', element: `a:${c.localName}` };
    }
  }
  const ref = child(child(wsp, 'wps', 'style'), 'a', 'fillRef');
  if (!ref) return { kind: 'none' };
  const idx = intAttr(ref, null, 'idx') ?? 0;
  if (idx === 0 || idx === 1000) return { kind: 'none' };
  if (idx === 1 || idx === 1001) {
    const col = fillColor(ref, theme);
    if (col) return { kind: 'rgb', rgb: col.rgb, alpha: col.alpha, element: 'a:fillRef' };
  }
  return { kind: 'unknown', element: 'a:fillRef' };
}

function vmlColor(raw: string | undefined): Rgb | null {
  const token = raw?.trim().split(/\s+/)[0];
  if (!token) return null;
  return parseHex(token) ?? NAMED_COLORS[token.toLowerCase()] ?? null;
}

function vmlOpacity(raw: string | undefined): number {
  if (!raw) return 1;
  const v = raw.trim();
  const n = Number.parseFloat(v);
  if (!Number.isFinite(n)) return 1;
  if (v.endsWith('f')) return n / 65536;
  if (v.endsWith('%')) return n / 100;
  return n;
}

/** VML shape fill; VML shapes are filled white unless filled="f". */
function vmlFill(shape: Element): Fill {
  if (/^(f|false)$/i.test(attr(shape, null, 'filled')?.trim() ?? '')) return { kind: 'none' };
  const fill = child(shape, 'v', 'fill');
  const type = attr(fill, null, 'type');
  if (type && type !== 'solid' && type !== 'background')
    return { kind: 'unknown', element: 'v:fill' };
  if (child(shape, 'v', 'imagedata')) return { kind: 'unknown', element: 'v:imagedata' };
  const raw = attr(fill, null, 'color') ?? attr(shape, null, 'fillcolor');
  const rgb = raw === undefined ? WHITE : vmlColor(raw);
  if (!rgb) return { kind: 'unknown', element: 'v:fill' };
  return { kind: 'rgb', rgb, alpha: vmlOpacity(attr(fill, null, 'opacity')), element: 'v:fill' };
}

interface Look {
  firstRow: boolean;
  lastRow: boolean;
  firstColumn: boolean;
  lastColumn: boolean;
  noHBand: boolean;
  noVBand: boolean;
}

/** Word's default look (04A0) when a table has no w:tblLook. */
const DEFAULT_LOOK: Look = {
  firstRow: true,
  lastRow: false,
  firstColumn: true,
  lastColumn: false,
  noHBand: false,
  noVBand: true,
};

function parseLook(el: Element | undefined): Look {
  if (!el) return DEFAULT_LOOK;
  const hex = attr(el, 'w', 'val');
  const bits = hex && /^[0-9a-f]+$/i.test(hex) ? Number.parseInt(hex, 16) : 0;
  const flag = (name: string, bit: number): boolean => {
    const v = attr(el, 'w', name);
    return v === undefined ? (bits & bit) !== 0 : isOn(v);
  };
  return {
    firstRow: flag('firstRow', 0x20),
    lastRow: flag('lastRow', 0x40),
    firstColumn: flag('firstColumn', 0x80),
    lastColumn: flag('lastColumn', 0x100),
    noHBand: flag('noHBand', 0x200),
    noVBand: flag('noVBand', 0x400),
  };
}

function conditions(
  look: Look,
  style: TableStyle,
  row: number,
  rows: number,
  c0: number,
  c1: number,
  cols: number,
): Set<TableCondition> {
  const set = new Set<TableCondition>(['wholeTable']);
  const firstRow = look.firstRow && row === 0;
  const lastRow = look.lastRow && row === rows - 1;
  const firstCol = look.firstColumn && c0 === 0;
  const lastCol = look.lastColumn && c1 >= cols;
  if (firstRow) set.add('firstRow');
  if (lastRow) set.add('lastRow');
  if (firstCol) set.add('firstCol');
  if (lastCol) set.add('lastCol');
  if (!look.noHBand && !firstRow && !lastRow) {
    const i = Math.max(0, row - (look.firstRow ? 1 : 0));
    set.add(Math.floor(i / style.rowBand) % 2 === 0 ? 'band1Horz' : 'band2Horz');
  }
  if (!look.noVBand && !firstCol && !lastCol) {
    const i = Math.max(0, c0 - (look.firstColumn ? 1 : 0));
    set.add(Math.floor(i / style.colBand) % 2 === 0 ? 'band1Vert' : 'band2Vert');
  }
  if (firstRow && firstCol) set.add('nwCell');
  if (firstRow && lastCol) set.add('neCell');
  if (lastRow && firstCol) set.add('swCell');
  if (lastRow && lastCol) set.add('seCell');
  return set;
}

/** Rows / cells, looking through content controls and custom XML wrappers. */
function collect(parent: Element, local: string): Element[] {
  const out: Element[] = [];
  for (const c of elements(parent)) {
    if (isEl(c, 'w', local)) out.push(c);
    else if (isEl(c, 'w', 'sdt')) {
      const content = child(c, 'w', 'sdtContent');
      if (content) append(out, collect(content, local));
    } else if (isEl(c, 'w', 'customXml')) append(out, collect(c, local));
  }
  return out;
}

interface Cell {
  tc: Element;
  c0: number;
  c1: number;
}

/**
 * Looks up the height of a cell by row and first column: that of its row when it is fixed (w:hRule="exact"), and of all
 * rows it covers when it is merged downwards. Undefined when one of them can grow with its content.
 */
function fixedHeights(
  trs: readonly Element[],
  rows: readonly (readonly Cell[])[],
): (row: number, c0: number) => number | undefined {
  const heights = trs.map((tr) => {
    const h = child(child(tr, 'w', 'trPr'), 'w', 'trHeight');
    return attr(h, 'w', 'hRule') === 'exact' ? twipsToPt(attr(h, 'w', 'val')) : undefined;
  });
  const merges = rows.map((cells) => {
    const byColumn = new Map<number, 'restart' | 'continue'>();
    for (const { tc, c0 } of cells) {
      const m = child(child(tc, 'w', 'tcPr'), 'w', 'vMerge');
      if (m) byColumn.set(c0, attr(m, 'w', 'val') === 'restart' ? 'restart' : 'continue');
    }
    return byColumn;
  });
  return (row, c0) => {
    let sum = heights[row];
    const merge = merges[row]?.get(c0);
    if (merge !== 'restart') return sum;
    for (let r = row + 1; sum !== undefined && merges[r]?.get(c0) === 'continue'; r++) {
      const h = heights[r];
      sum = h === undefined ? undefined : sum + h;
    }
    return sum;
  };
}

function table(tbl: Element, ctx: Ctx, out: Para[]): void {
  const { sheet, theme } = ctx.env;
  const tblPr = child(tbl, 'w', 'tblPr');
  const styleId = attr(child(tblPr, 'w', 'tblStyle'), 'w', 'val') ?? sheet.defaultTableStyle;
  const style = sheet.tableStyle(styleId);
  const look = parseLook(child(tblPr, 'w', 'tblLook'));
  const tblShd = parseShd(child(tblPr, 'w', 'shd'), theme) ?? style?.tblShd;
  const trs = collect(tbl, 'tr');
  const rows = trs.map((tr) => {
    const before = intAttr(child(child(tr, 'w', 'trPr'), 'w', 'gridBefore'), 'w', 'val') ?? 0;
    let col = Math.min(before, MAX_GRID_SPAN);
    return collect(tr, 'tc').map((tc) => {
      const span = intAttr(child(child(tc, 'w', 'tcPr'), 'w', 'gridSpan'), 'w', 'val') ?? 1;
      const cell = { tc, c0: col, c1: col + Math.min(Math.max(1, span), MAX_GRID_SPAN) };
      col = cell.c1;
      return cell;
    });
  });
  const grid = child(tbl, 'w', 'tblGrid');
  const cols = rows.reduce(
    (max, cells) => Math.max(max, cells.at(-1)?.c1 ?? 0),
    grid ? childrenNamed(grid, 'w', 'gridCol').length : 0,
  );
  const cellHeight = fixedHeights(trs, rows);
  rows.forEach((cells, r) => {
    for (const { tc, c0, c1 } of cells) {
      let rPr: RunProps = style?.rPr ?? {};
      let pPr: ParaProps = style?.pPr ?? {};
      let condShd: Fill | undefined;
      if (style) {
        const active = conditions(look, style, r, rows.length, c0, c1, cols);
        for (const k of TABLE_CONDITIONS) {
          const f = active.has(k) ? style.cond.get(k) : undefined;
          if (!f) continue;
          rPr = mergeProps(rPr, f.rPr);
          pPr = { ...pPr, ...f.pPr };
          condShd = f.shd ?? condShd;
        }
      }
      const tcShd =
        parseShd(child(child(tc, 'w', 'tcPr'), 'w', 'shd'), theme) ?? condShd ?? style?.tcShd;
      const layers = [...ctx.layers];
      if (tblShd) layers.push(tblShd);
      if (tcShd) layers.push(tcShd);
      const height = cellHeight(r, c0);
      const rowPt = height === undefined ? ctx.rowPt : Math.min(height, ctx.rowPt ?? height);
      const table = styleId ? { id: styleId, rPr, pPr } : undefined;
      walkBlock(tc, { ...ctx, layers, nested: true, rowPt, table }, out);
    }
  });
}

interface ContrastVerdict {
  hiddenness: Hiddenness;
  evidence: Evidence;
}

/** Glyph colour after opacity, or null when nothing is painted. */
function ink(p: Paint, bg: Rgb): Rgb | null {
  if (p.kind === 'rgb') return blend(p.rgb, bg, p.alpha);
  return p.kind === 'none' ? bg : null;
}

/**
 * Text colour against the effective background (highlight > run shading > paragraph shading > cell /
 * table shading > shape fill > page colour). Undecidable cases (automatic colour, gradients, pictures)
 * return undefined, so they are never reported.
 */
function lowContrast(eff: EffectiveRun, pctx: ParaCtx): ContrastVerdict | undefined {
  const { env } = pctx;
  const paint = eff.paint;
  if (paint.kind === 'auto' || paint.kind === 'unknown') return undefined;
  if (eff.outline?.kind === 'unknown') return undefined;
  let bg: Rgb | null = env.page.kind === 'rgb' ? env.page.rgb : null;
  let fromPage = env.page.kind === 'rgb';
  const stack = [...pctx.layers, pctx.pShd, eff.shd, eff.highlight];
  for (const layer of stack) {
    if (!layer || layer.kind === 'none') continue;
    if (layer.kind === 'unknown') bg = null;
    else if (layer.alpha >= 1) bg = layer.rgb;
    else if (bg) bg = blend(layer.rgb, bg, layer.alpha);
    fromPage = false;
  }
  if (!bg) return undefined;
  const contrastOn = (under: Rgb): number => {
    let best = 1;
    for (const p of [paint, eff.outline]) {
      const c = p ? ink(p, under) : null;
      if (c) best = Math.max(best, contrastRatio(c, under));
    }
    return best;
  };
  const contrast = contrastOn(bg);
  if (contrast >= env.minContrast) return undefined;
  const maybeOnGraphic =
    fromPage &&
    env.behindFills.some((f) => {
      if (f.kind !== 'rgb') return true;
      const under = bg && f.alpha < 1 ? blend(f.rgb, bg, f.alpha) : f.rgb;
      return contrastOn(under) >= env.minContrast;
    });
  const hiddenness: Hiddenness = maybeOnGraphic
    ? 'possible'
    : contrast < CERTAIN_CONTRAST
      ? 'certain'
      : 'likely';
  const metrics: Evidence['metrics'] = {
    element: paint.element,
    value: paint.kind === 'rgb' ? toHex(paint.rgb) : 'noFill',
    contrast: Math.round(contrast * 100) / 100,
    bgColor: toHex(bg),
  };
  if (paint.kind === 'rgb' && paint.alpha < 1) metrics.alpha = Math.round(paint.alpha * 100) / 100;
  if (maybeOnGraphic) metrics.behindTextGraphics = true;
  return { hiddenness, evidence: { method: 'xml', metrics } };
}

/** Why a human cannot see the run, if they cannot. Strongest reason first. */
function classify(eff: EffectiveRun, pctx: ParaCtx): HiddenRun | undefined {
  const { env } = pctx;
  let vanish: Evidence | undefined;
  if (pctx.forcedVanish) {
    vanish = { method: 'xml', metrics: { element: 'w:vanish', value: 'true', anchor: true } };
  } else if (eff.vanish) {
    const metrics: Evidence['metrics'] = { element: 'w:vanish', value: 'true' };
    if (eff.vanishVia && eff.vanishVia !== 'direct') metrics.style = eff.vanishVia;
    vanish = { method: 'xml', metrics };
  } else if (eff.specVanish) {
    vanish = { method: 'xml', metrics: { element: 'w:specVanish', value: 'true' } };
  }
  const color = lowContrast(eff, pctx);
  const small: Evidence[] = [];
  if (
    eff.sizeHalfPt < env.minHalfPt ||
    (eff.sizeHalfPt < TINY_ABS_HALF_PT && eff.sizeHalfPt < TINY_REL * env.bodyHalfPt)
  ) {
    small.push({
      method: 'xml',
      metrics: { element: eff.sizeElement, value: eff.sizeHalfPt, fontSizePt: eff.sizeHalfPt / 2 },
    });
  }
  if (eff.scalePct < MIN_SCALE_PCT) {
    small.push({ method: 'xml', metrics: { element: 'w:w', value: eff.scalePct } });
  }
  const { lineRule, linePt } = pctx.layout;
  const minHeight = (eff.sizeHalfPt / 2) * MIN_VISIBLE_HEIGHT;
  const cut = (pt: number | undefined): pt is number =>
    pt !== undefined && pt > 0 && pt < minHeight;
  if (lineRule === 'exact' && cut(linePt))
    small.push(xmlEvidence('w:spacing', `${round2(linePt)}pt`));
  if (cut(pctx.rowPt)) small.push(xmlEvidence('w:trHeight', `${round2(pctx.rowPt)}pt`));
  const others = (first: Evidence[]): Evidence[] => [
    ...first,
    ...[vanish, color?.evidence, ...small].filter(
      (e): e is Evidence => e !== undefined && !first.includes(e),
    ),
  ];
  if (vanish) {
    return { technique: 'docx-vanish', hiddenness: 'certain', evidence: others([vanish]) };
  }
  if (pctx.boxHidden) {
    return { ...pctx.boxHidden, evidence: others([...pctx.boxHidden.evidence]) };
  }
  if (color && color.hiddenness === 'certain') {
    return {
      technique: 'docx-same-color',
      hiddenness: 'certain',
      evidence: others([color.evidence]),
    };
  }
  if (small.length > 0) {
    return { technique: 'docx-tiny', hiddenness: 'likely', evidence: others(small) };
  }
  if (color) {
    return {
      technique: 'docx-same-color',
      hiddenness: color.hiddenness,
      evidence: others([color.evidence]),
    };
  }
  return undefined;
}

/** Letter paper with one-inch margins: the least assumed where the sections say less or nothing. */
const MIN_PAGE_WIDTH_PT = 612;
const MIN_LEFT_ROOM_PT = 72;

/**
 * How far text can be from the left edge of the page before an indent moves it, and the page width, in points: the largest
 * of all sections. Margins may be mirrored on even pages, and a second column can start anywhere on the page.
 */
export function pageRoom(body: Element): { leftRoomPt: number; pageWidthPt: number } {
  let leftRoomPt = MIN_LEFT_ROOM_PT;
  let pageWidthPt = MIN_PAGE_WIDTH_PT;
  let columns = false;
  for (const el of elements(body)) {
    const sect = isEl(el, 'w', 'p') ? child(child(el, 'w', 'pPr'), 'w', 'sectPr') : el;
    if (!isEl(sect, 'w', 'sectPr')) continue;
    const mar = child(sect, 'w', 'pgMar');
    const margin = (side: string): number => twipsToPt(attr(mar, 'w', side)) ?? 0;
    const sides = Math.max(margin('left'), margin('start'), margin('right'), margin('end'));
    leftRoomPt = Math.max(leftRoomPt, sides + margin('gutter'));
    pageWidthPt = Math.max(pageWidthPt, twipsToPt(attr(child(sect, 'w', 'pgSz'), 'w', 'w')) ?? 0);
    const cols = child(sect, 'w', 'cols');
    if ((intAttr(cols, 'w', 'num') ?? 1) > 1 || child(cols, 'w', 'col')) columns = true;
  }
  return { leftRoomPt: leftRoomPt + (columns ? pageWidthPt : 0), pageWidthPt };
}

/** Page colour from w:document/w:background (an image or gradient page fill is 'unknown'). */
export function pageBackground(documentRoot: Element, theme: Theme): Fill {
  const white: Fill = { kind: 'rgb', rgb: WHITE, alpha: 1, element: 'page' };
  const bg = child(documentRoot, 'w', 'background');
  if (!bg) return white;
  const vFill = findFirst(bg, (e) => isEl(e, 'v', 'fill'));
  const type = attr(vFill, null, 'type');
  if (type && type !== 'solid') return { kind: 'unknown', element: 'w:background' };
  const c = themedColor(theme, bg, 'color', 'themeColor', 'themeTint', 'themeShade');
  return c && c !== 'auto' ? { kind: 'rgb', rgb: c, alpha: 1, element: 'w:background' } : white;
}

function findFirst(el: Element, pred: (e: Element) => boolean): Element | undefined {
  for (const c of elements(el)) {
    if (pred(c)) return c;
    const deeper = findFirst(c, pred);
    if (deeper) return deeper;
  }
  return undefined;
}

/**
 * Fills of graphics placed behind the text (wp:anchor behindDoc, VML with a negative z-index). Pictures
 * and undecidable fills are 'unknown'; unfilled shapes are ignored.
 */
export function behindTextFills(root: Element, theme: Theme): Fill[] {
  const out: Fill[] = [];
  const visit = (el: Element): void => {
    for (const c of elements(el)) {
      if (isEl(c, 'wp', 'anchor') && isOn(attr(c, null, 'behindDoc'))) {
        const wsp = findFirst(c, (e) => isEl(e, 'wps', 'wsp'));
        const fill: Fill = wsp ? shapeFill(wsp, theme) : { kind: 'unknown', element: 'wp:anchor' };
        if (fill.kind !== 'none') out.push(fill);
        continue;
      }
      if (isVmlShape(c) && /z-index:\s*-/i.test(attr(c, null, 'style') ?? '')) {
        const fill = vmlFill(c);
        if (fill.kind !== 'none') out.push(fill);
        continue;
      }
      visit(c);
    }
  };
  visit(root);
  return out;
}

/**
 * The fills without repeats: every faint run is compared with each of them. A document with more colours than
 * MAX_BEHIND_FILLS is treated like one with a picture there, whose colour is unknown.
 */
export function distinctFills(fills: readonly Fill[]): Fill[] {
  const out = new Map<string, Fill>();
  for (const f of fills) {
    const key = f.kind === 'rgb' ? `${toHex(f.rgb)} ${f.alpha}` : f.kind;
    if (!out.has(key)) out.set(key, f);
    if (out.size > MAX_BEHIND_FILLS) return [{ kind: 'unknown', element: 'wp:anchor' }];
  }
  return [...out.values()];
}
