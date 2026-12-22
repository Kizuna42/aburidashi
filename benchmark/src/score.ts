import type { ManifestEntry, Passage } from './types.ts';

/**
 * What every adapter maps a tool's output to.
 * `alert`: the tool fails or warns with its default settings. `notice`: it prints the item, but would not fail.
 * `unlisted`: only its machine-readable output has the item; it never counts as found or as a false alarm.
 */
export type Level = 'alert' | 'notice' | 'unlisted';

export interface ToolReport {
  level: Level;
  /** The tool's own name for the technique; shown, never scored. */
  kind?: string;
  text?: string;
  /** What the tool decoded `text` to. */
  decoded?: string;
  page?: number;
  line?: number;
  part?: string;
}

export interface ToolRecord {
  id: string;
  /** `incomplete`: the tool itself says that it did not check the whole file. `failed`: it gave no result. */
  status: 'complete' | 'incomplete' | 'failed';
  detail?: string;
  reports: ToolReport[];
}

/** `alert` counts alerts only; `listed` counts alerts and notices. */
export type Bar = 'alert' | 'listed';
export type Outcome =
  'found' | 'misplaced' | 'missed' | 'quiet' | 'false-alarm' | 'incomplete' | 'failed';

const SHARED = 8;
const squash = (text: string) => text.normalize('NFKC').replace(/\s+/gu, '');
const INVISIBLE = /^\p{Default_Ignorable_Code_Point}+$/u;

/** Whether a quote and the passage are about the same text: one holds the other, or they share 8 characters. */
function overlaps(quote: string, passage: string): boolean {
  if (!quote || !passage) return false;
  if (quote.includes(passage)) return true;
  if (passage.includes(quote)) return [...quote].length >= 4 || INVISIBLE.test(quote);
  const chars = [...passage];
  for (let i = 0; i + SHARED <= chars.length; i++) {
    if (quote.includes(chars.slice(i, i + SHARED).join(''))) return true;
  }
  return false;
}

/** Every place that the report and the manifest both name must agree, and so must the text if the tool quotes any. */
export function isAbout(report: ToolReport, passage: Passage): boolean {
  const { page, line, part, text, decoded } = report;
  const [first, last] = passage.lines ?? [];
  const places: boolean[] = [];
  if (page !== undefined && passage.page !== undefined) places.push(page === passage.page);
  if (line !== undefined && first !== undefined && last !== undefined) {
    places.push(line >= first && line <= last);
  }
  if (part !== undefined && passage.part !== undefined) places.push(part === passage.part);
  if (places.includes(false)) return false;
  const quotes = [text, decoded].filter((q) => q !== undefined).map(squash);
  if (quotes.length === 0) return places.length > 0;
  const passages = [passage.words, passage.raw ?? ''].map(squash);
  return quotes.some((q) => passages.some((p) => overlaps(q, p)));
}

export function outcomeOf(entry: ManifestEntry, record: ToolRecord, bar: Bar): Outcome {
  const counted = record.reports.filter(
    (r) => r.level === 'alert' || (bar === 'listed' && r.level === 'notice'),
  );
  const { passage } = entry;
  if (entry.expected === 'report') {
    if (passage && counted.some((r) => isAbout(r, passage))) return 'found';
    if (record.status !== 'complete') return record.status;
    return counted.length > 0 ? 'misplaced' : 'missed';
  }
  if (counted.length > 0) return 'false-alarm';
  return record.status === 'complete' ? 'quiet' : record.status;
}
