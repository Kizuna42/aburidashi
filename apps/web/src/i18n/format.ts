import type { Evidence, Location } from '@aburidashi/core';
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

/** Turns one Evidence into display chips (metric keys per DESIGN.md §4). Unknown keys are shown raw. */
export function formatEvidence(ev: Evidence, d: Dict): EvidenceChip[] {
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
      if (typeof prop === 'string') {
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
      if (typeof construct === 'string') chips.push({ text: e.construct[construct] ?? construct });
      const field = take('field');
      if (typeof field === 'string' && field) chips.push({ text: e.field(field), code: true });
      break;
    }
  }

  for (const [k, v] of Object.entries(m)) {
    if (!used.has(k)) chips.push({ text: `${k}=${String(v)}`, code: true });
  }
  return chips;
}

export function formatLocation(loc: Location, d: Dict): string {
  const parts: string[] = [];
  if (loc.page !== undefined) parts.push(d.location.page(loc.page));
  if (loc.part && loc.part !== 'body' && loc.part !== 'word/document.xml') {
    parts.push(d.location.part[loc.part] ?? loc.part);
  }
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
