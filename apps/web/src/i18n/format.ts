import type { CoverageEntry, Evidence, Location, Technique } from '@aburidashi/core';
import type { Dict } from './types';

export interface EvidenceChip {
  text: string;
  /** CSS colour shown as a swatch next to the text. */
  swatch?: string;
  /** Machine-ish token (property, element, code points) – shown in monospace. */
  code?: boolean;
}

const HEX = /^#[0-9a-f]{6}$/i;

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** 1 decimal at most, no trailing zero: 10.5, 1, 0.3. */
function short(n: number): string {
  return String(Math.round(n * 10) / 10);
}

function inkPercent(ratio: number): string {
  const pct = ratio * 100;
  if (pct === 0) return '0';
  if (pct < 1) return pct.toFixed(1);
  return String(Math.round(pct));
}

function colour(v: unknown): string | null {
  return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : null;
}

const RGB = /^rgba?\(\s*(\d{1,3})[,\s]+(\d{1,3})[,\s]+(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/i;

/** A hex colour, or an opaque computed rgb()/rgba() colour as hex ('rgb(255, 255, 255)' → '#ffffff'). */
function anyColour(v: unknown): string | null {
  const hex = colour(v);
  if (hex || typeof v !== 'string') return hex;
  const m = RGB.exec(v.trim());
  if (!m || (m[4] !== undefined && m[4] !== '1' && m[4] !== '100%')) return null;
  const parts = [m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)));
  return `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Turns one Evidence into display chips (metric keys per DESIGN.md §4). Unknown metric keys are shown raw as
 * code (key=value); unknown constructs get a generic label. `technique` tells apart metrics whose meaning
 * depends on the finding (an HTML 'covered' finding's background-color is the cover's, not the text's).
 */
export function formatEvidence(ev: Evidence, d: Dict, technique?: Technique): EvidenceChip[] {
  const m = ev.metrics;
  const used = new Set<string>();
  const take = (k: string): unknown => {
    used.add(k);
    return m[k];
  };
  const chips: EvidenceChip[] = [];
  const e = d.evidence;

  switch (ev.method) {
    case 'diff-render': {
      const ink = num(take('inkRatio'));
      if (ink !== null) chips.push({ text: e.ink(inkPercent(ink)) });
      const contrast = num(take('maxContrast'));
      if (contrast !== null) chips.push({ text: e.contrast(contrast.toFixed(2)) });
      const bg = colour(take('bgColor'));
      if (bg) chips.push({ text: e.background(bg), swatch: bg });
      break;
    }
    case 'operator-state': {
      const fill = colour(take('fill'));
      if (fill) chips.push({ text: e.fill(fill), swatch: fill });
      const alpha = num(take('alpha'));
      if (alpha !== null) chips.push({ text: e.alpha(short(alpha)) });
      const mode = num(take('renderMode'));
      if (mode !== null) chips.push({ text: e.renderMode(String(mode), mode === 3 || mode === 7) });
      const size = num(take('fontSizePt'));
      if (size !== null) chips.push({ text: e.fontSize(short(size)) });
      break;
    }
    case 'geometry': {
      const size = num(take('fontSizePt'));
      const body = num(take('bodyMedianPt'));
      if (size !== null && body !== null)
        chips.push({ text: e.fontVsBody(short(size), short(body)) });
      else if (size !== null) chips.push({ text: e.fontSize(short(size)) });
      const x = num(take('x'));
      const y = num(take('y'));
      if (x !== null && y !== null) chips.push({ text: e.position(short(x), short(y)) });
      const w = num(take('pageW'));
      const h = num(take('pageH'));
      if (w !== null && h !== null) chips.push({ text: e.pageSize(short(w), short(h)) });
      break;
    }
    case 'computed-style': {
      const prop = take('property');
      const value = take('value');
      if (prop === 'covered-by' && typeof value === 'string') {
        chips.push({ text: e.coveredBy(value), code: true });
      } else if (prop === 'background-color' && technique === 'covered' && anyColour(value)) {
        const hex = anyColour(value) as string;
        chips.push({ text: e.coverColor(hex), swatch: hex });
      } else if (typeof prop === 'string') {
        const text = value === undefined || value === '' ? prop : `${prop}:${String(value)}`;
        const swatch = colour(value) ?? undefined;
        chips.push(swatch ? { text, code: true, swatch } : { text, code: true });
      }
      break;
    }
    case 'xml': {
      const element = take('element');
      const value = take('value');
      if (typeof element === 'string') {
        const bare = value === undefined || value === true || value === 'true' || value === '';
        chips.push({ text: bare ? element : `${element}=${String(value)}`, code: true });
      }
      break;
    }
    case 'codepoint': {
      const list = take('codepoints');
      const count = num(take('count'));
      if (typeof list === 'string') {
        chips.push({
          text: count !== null ? e.codepoints(list, String(count)) : list,
          code: true,
        });
      }
      break;
    }
    case 'source': {
      const construct = take('construct');
      if (typeof construct === 'string')
        chips.push({ text: e.construct[construct] ?? e.unknownConstruct });
      const field = take('field');
      if (typeof field === 'string' && field) {
        const chip = sourceField(typeof construct === 'string' ? construct : '', field, d);
        if (chip) chips.push(chip);
      }
      break;
    }
  }

  for (const [k, v] of Object.entries(m)) {
    if (!used.has(k)) chips.push({ text: `${k}=${String(v)}`, code: true });
  }
  return chips;
}

/** The field chip of 'source' evidence, worded for its construct; null when it would repeat the construct. */
function sourceField(construct: string, field: string, d: Dict): EvidenceChip | null {
  const e = d.evidence;
  switch (construct) {
    // A bookmark's only field is its title, and a <title> element's is itself.
    case 'outline':
    case 'title':
      return null;
    case 'attribute':
      return { text: e.attribute(field), code: true };
    case 'md-attribute': {
      const named = e.mdField[field];
      return named ? { text: named } : { text: e.attribute(field), code: true };
    }
    case 'fallback':
      return { text: e.fallback(field), code: true };
    case 'attachment':
      return { text: e.attachment(field), code: true };
    default:
      return { text: e.field(field), code: true };
  }
}

const MAIN_DOCUMENT = /^word\/document\d*\.xml$/i;

/** Body parts are not named in a location: the page or line already says where. */
export function isBodyPart(part: string | undefined): boolean {
  return !part || part === 'body' || MAIN_DOCUMENT.test(part);
}

/** DOCX package paths by kind; the keys name entries of Dict.location.part. */
const PART_KINDS: readonly [RegExp, string][] = [
  [/(?:^|\/)header\d*\.xml$/, 'header'],
  [/(?:^|\/)footer\d*\.xml$/, 'footer'],
  [/(?:^|\/)footnotes\.xml$/, 'footnotes'],
  [/(?:^|\/)endnotes\.xml$/, 'endnotes'],
  [/(?:^|\/)comments\.xml$/, 'comments'],
  [/(?:^|\/)settings\.xml$/, 'settings'],
  [/^docprops\//, 'docprops'],
  [/^customxml\//, 'customxml'],
  [MAIN_DOCUMENT, 'body'],
];

/** A logical part or DOCX package path in words; unknown paths are kept as they are. */
export function formatPart(part: string, d: Dict): string {
  const names = d.location.part;
  const exact = names[part];
  if (exact) return exact;
  const path = part.toLowerCase();
  const key = PART_KINDS.find(([re]) => re.test(path))?.[1];
  return (key && names[key]) || part;
}

const PAGES_DETAIL = /^pages (?:1-)?(\d+) of (\d+)$/;

/**
 * An engine coverage detail in words ('pages 1-100 of 131' → 'pages 1–100 of 131' / '全 131 ページ中 1〜100
 * ページ'). Details without a known shape are returned unchanged.
 */
export function formatCoverageDetail(c: Pick<CoverageEntry, 'detail'>, d: Dict): string {
  const detail = c.detail?.trim() ?? '';
  const w = d.coverageDetail;
  let m = PAGES_DETAIL.exec(detail);
  if (m) return w.pages(Number(m[1]), Number(m[2]));
  m = /^(\d+) comments?$/.exec(detail);
  if (m) return w.comments(Number(m[1]));
  m = /^(\d+) fields?$/.exec(detail);
  if (m) return w.fields(Number(m[1]));
  m = /^(\d+) paragraphs? in (\d+) parts?$/.exec(detail);
  if (m) return w.paragraphs(Number(m[1]), Number(m[2]));
  m = /^(\d+) hidden of (\d+)$/.exec(detail);
  if (m) return w.layers(Number(m[1]), Number(m[2]));
  return detail;
}

export function formatLocation(loc: Location, d: Dict): string {
  const parts: string[] = [];
  if (loc.page !== undefined) parts.push(d.location.page(loc.page));
  if (loc.part && !isBodyPart(loc.part)) parts.push(formatPart(loc.part, d));
  if (loc.line !== undefined) parts.push(d.location.line(loc.line, loc.column));
  if (loc.selector) parts.push(loc.selector);
  return parts.join(' · ');
}

export function formatNumber(n: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(n);
}

export function formatPercent(ratio: number, locale: string): string {
  const digits = ratio > 0 && ratio < 0.1 ? 1 : 0;
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  }).format(ratio);
}

export function formatBytes(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const digits = i === 0 || v >= 100 ? 0 : 1;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(v)} ${units[i]}`;
}
