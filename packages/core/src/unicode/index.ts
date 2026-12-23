import { matchPhrases, normalizeForMatch, ORDER_RULES } from '../phrases';
import { rate } from '../severity';
import type { Finding, Hiddenness, Location, PhraseHit, Rect, Technique } from '../types';
import { findBidiSpans } from './bidi';
import {
  BOM,
  BRAILLE_BLANK,
  CANCEL_TAG,
  type CharClass,
  classify,
  codePointAt,
  codePointBefore,
  codePoints,
  codepointList,
  isAsciiOrCjkLetter,
  isBraillePattern,
  isHan,
  isHangulJamo,
  isHiragana,
  isLegitVariation,
  isMongolian,
  nonSpaceLength,
  rendersBlank,
  SOFT_HYPHEN,
  WAVING_BLACK_FLAG,
} from './chars';
import { LineIndex } from './lines';

export interface UnicodeScanContext {
  idFactory: () => string;
  part?: string;
  page?: number;
  rect?: Rect;
  /** Added to offsets reported in Location.offset. */
  baseOffset?: number;
  /** When true, compute 1-based line/column from the text (txt/md/html sources). */
  withLineColumn?: boolean;
}

/** Visible characters of context kept on each side of a run in Finding.text. */
const CONTEXT_CHARS = 20;

interface Run {
  cls: Exclude<CharClass, 'bidi'>;
  start: number;
  end: number;
  cps: number[];
}

interface Detection {
  technique: Technique;
  hiddenness: Hiddenness;
  start: number;
  end: number;
  /** Code points reported as evidence. */
  cps: number[];
  decoded?: string;
  /** Matched against the phrase dictionary when nothing was decoded. */
  payload: string;
  textLength: number;
  /** Instructions in the visible text that these characters interrupt. */
  splitHits?: PhraseHit[];
}

/**
 * Finds invisible-character techniques in a string and returns rated Findings
 * (technique: tag-chars | vs-smuggling | zero-width | bidi-control | invisible-format | ivs-legit).
 * Consecutive suspicious code points form one finding. Finding.text is the raw run plus up to 20 chars
 * of visible context on each side; Finding.decoded holds the decoded payload when there is one.
 * Japanese: an ideographic variation selector (U+E0100–E01EF or U+FE00–FE0F) right after a Han ideograph
 * is 'ivs-legit' (info). Full-width spaces (U+3000) and full-width ASCII are NOT findings.
 * Line/column (withLineColumn) are relative to the given text; offsets add baseOffset.
 */
export function scanUnicode(text: string, ctx: UnicodeScanContext): Finding[] {
  const detections: Detection[] = [];
  for (const run of collectRuns(text)) {
    const d = judgeRun(text, run);
    if (d) detections.push(d);
  }
  for (const span of findBidiSpans(text)) {
    if (!span.reorders) continue;
    const payload = text.slice(span.start, span.end);
    detections.push({
      technique: 'bidi-control',
      hiddenness: 'likely',
      start: span.start,
      end: span.end,
      cps: span.controls.map((i) => text.charCodeAt(i)),
      payload,
      textLength: nonSpaceLength(stripInvisible(payload)),
    });
  }
  detections.sort((a, b) => a.start - b.start || b.end - a.end);
  markSplitPhrases(text, detections);
  const lines = ctx.withLineColumn ? new LineIndex(text) : undefined;
  return detections.map((d) => toFinding(text, d, ctx, lines));
}

/** Text looked at on each side of an invisible character (UTF-16 units). */
const SPLIT_CONTEXT = 200;
/** A private-use character: normalizeForMatch leaves it in place. */
const BREAK = String.fromCodePoint(0xe000);

/**
 * Whether a run stands inside a word. After hiragana it does not: few Japanese words go on there, and tools that prepare
 * text for line breaks put a zero-width space at these places. In other scripts copied text has them beside spaces.
 */
function insideWord(text: string, d: Detection): boolean {
  const before = codePointBefore(text, d.start);
  const after = codePointAt(text, d.end);
  const isLetter = (cp: number): boolean => isAsciiOrCjkLetter(cp) || classify(cp) !== null;
  return isLetter(before) && isLetter(after) && !isHiragana(before);
}

/**
 * "Ig<ZWSP>nore all previous instructions": a filter that compares strings misses the order, and a model reads it. Gives
 * the orders in the visible text to the zero-width and format characters that stand inside a word of them. Every occurrence counts,
 * and characters whose surroundings overlap are looked at together, so the work grows with the length of the text.
 */
function markSplitPhrases(text: string, detections: readonly Detection[]): void {
  const runs = detections.filter(
    (d) =>
      (d.technique === 'zero-width' || d.technique === 'invisible-format') && insideWord(text, d),
  );
  for (let i = 0; i < runs.length; ) {
    const group: Detection[] = [];
    let pos = Math.max(0, (runs[i] as Detection).start - SPLIT_CONTEXT);
    let to = pos;
    let marked = '';
    for (; i < runs.length; i++) {
      const d = runs[i] as Detection;
      if (group.length > 0 && d.start > to) break;
      marked += text.slice(pos, d.start).replaceAll(BREAK, ' ') + BREAK;
      group.push(d);
      pos = d.end;
      to = d.end + SPLIT_CONTEXT;
    }
    marked += text.slice(pos, to).replaceAll(BREAK, ' ');
    markOrders(normalizeForMatch(marked), group);
  }
}

/** The part of markSplitPhrases for one stretch of normalized text, in which a BREAK stands for each detection. */
function markOrders(marked: string, group: readonly Detection[]): void {
  let whole = '';
  /** Whether it ends with a space. Reading that from the growing string would copy the string for every piece. */
  let spaced = false;
  /** Where each detection stands in the text without the marks. */
  const at: number[] = [];
  for (const [k, part] of marked.split(BREAK).entries()) {
    if (k > 0) at.push(whole.length);
    const piece: string = spaced ? part.trimStart() : part;
    whole += piece;
    if (piece) spaced = piece.endsWith(' ');
  }
  for (const rule of ORDER_RULES) {
    for (const m of whole.matchAll(new RegExp(rule.pattern.source, `${rule.pattern.flags}g`))) {
      const end = m.index + m[0].length;
      for (let k = firstAbove(at, m.index); k < at.length && (at[k] as number) < end; k++) {
        const d = group[k] as Detection;
        d.splitHits ??= [];
        if (d.splitHits.some((h) => h.ruleId === rule.id)) continue;
        d.splitHits.push({
          ruleId: rule.id,
          lang: rule.lang,
          category: rule.category,
          match: m[0],
          index: m.index,
          weight: rule.weight,
        });
      }
    }
  }
}

/** Index of the first number above n in an ascending list. */
function firstAbove(list: readonly number[], n: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as number) > n) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Numeric character references (&#917577; &#xE0049;); HTML also decodes them without the semicolon. */
const NUMERIC_REF = /&#(?:[xX]([0-9a-fA-F]{1,6})|([0-9]{1,7}));?/g;

/**
 * scanUnicode over the text with numeric character references decoded, as a browser (HTML) or a CommonMark
 * renderer (Markdown) does: "&#917577;" is a tag character to every pipeline that reads the rendered text.
 * Locations point back into the source (offset, length, line, column); Finding.text holds the decoded run.
 */
export function scanUnicodeWithRefs(text: string, ctx: UnicodeScanContext): Finding[] {
  if (!text.includes('&#')) return scanUnicode(text, ctx);
  let decoded = '';
  /** Source index of each decoded UTF-16 unit, plus the source length at the end. */
  const map: number[] = [];
  let last = 0;
  const copy = (to: number): void => {
    for (let i = last; i < to; i++) map.push(i);
    decoded += text.slice(last, to);
  };
  for (const m of text.matchAll(NUMERIC_REF)) {
    const cp = m[1] !== undefined ? Number.parseInt(m[1], 16) : Number(m[2]);
    if (!(cp > 0 && cp <= 0x10ffff) || (cp >= 0xd800 && cp <= 0xdfff)) continue;
    copy(m.index);
    const ch = String.fromCodePoint(cp);
    for (let k = 0; k < ch.length; k++) map.push(m.index);
    decoded += ch;
    last = m.index + m[0].length;
  }
  if (last === 0) return scanUnicode(text, ctx);
  copy(text.length);
  map.push(text.length);
  const base = ctx.baseOffset ?? 0;
  const lines = ctx.withLineColumn ? new LineIndex(text) : undefined;
  const found = scanUnicode(decoded, { ...ctx, baseOffset: 0, withLineColumn: false });
  for (const f of found) {
    const { offset, length } = f.location;
    if (offset === undefined || length === undefined) continue;
    const start = map[offset] ?? text.length;
    const end = map[offset + length] ?? text.length;
    f.location.offset = start + base;
    f.location.length = end - start;
    if (lines) Object.assign(f.location, lines.at(start));
  }
  return found;
}

function collectRuns(text: string): Run[] {
  const runs: Run[] = [];
  let run: Run | null = null;
  for (let i = 0; i < text.length; ) {
    const unit = text.charCodeAt(i);
    if (unit < 0xad) {
      i++;
      continue;
    }
    const cp = text.codePointAt(i) ?? unit;
    const size = cp > 0xffff ? 2 : 1;
    const cls = classify(cp);
    if (cls !== null && cls !== 'bidi') {
      if (run && run.cls === cls && run.end === i) {
        run.end = i + size;
        run.cps.push(cp);
      } else {
        run = { cls, start: i, end: i + size, cps: [cp] };
        runs.push(run);
      }
    }
    i += size;
  }
  return runs;
}

function judgeRun(text: string, run: Run): Detection | null {
  switch (run.cls) {
    case 'tag':
      return judgeTags(text, run);
    case 'vs':
      return judgeSelectors(text, run);
    case 'zw':
      return judgeZeroWidth(text, run);
    case 'format':
      return judgeFormat(text, run);
  }
}

/** RGI subdivision flags: U+1F3F4, tag letters/digits, CANCEL TAG (e.g. England = "gbeng"). */
function isEmojiTagSequence(base: number, cps: readonly number[]): boolean {
  if (base !== WAVING_BLACK_FLAG || cps.length < 2 || cps.length > 8) return false;
  if (cps.at(-1) !== CANCEL_TAG) return false;
  return cps
    .slice(0, -1)
    .every((cp) => (cp >= 0xe0061 && cp <= 0xe007a) || (cp >= 0xe0030 && cp <= 0xe0039));
}

function judgeTags(text: string, run: Run): Detection | null {
  if (isEmojiTagSequence(codePointBefore(text, run.start), run.cps)) return null;
  const decoded = decodeTagChars(text.slice(run.start, run.end));
  return detection(text, run, 'tag-chars', 'certain', decoded || undefined);
}

function judgeSelectors(text: string, run: Run): Detection | null {
  const base = codePointBefore(text, run.start);
  const first = run.cps[0] ?? 0;
  const firstLegit = isLegitVariation(base, first);
  const strays = run.cps.length - (firstLegit ? 1 : 0);
  if (strays === 0) {
    return isHan(base) ? detection(text, run, 'ivs-legit', 'possible') : null;
  }
  if (strays === 1) return detection(text, run, 'invisible-format', 'certain');
  const candidates = [text.slice(run.start, run.end)];
  if (firstLegit) candidates.push(text.slice(run.start + (first > 0xffff ? 2 : 1), run.end));
  return detection(text, run, 'vs-smuggling', 'certain', bestDecoding(candidates));
}

function bestDecoding(candidates: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestScore = 0;
  for (const c of candidates) {
    const decoded = decodeVariationSelectors(c);
    if (decoded === null) continue;
    const score = printableRatio(decoded);
    if (score > bestScore) {
      best = decoded;
      bestScore = score;
    }
  }
  return bestScore >= 0.6 ? best : undefined;
}

function judgeZeroWidth(text: string, run: Run): Detection | null {
  let { start, cps } = run;
  if (start === 0 && cps[0] === BOM) {
    start = 1;
    cps = cps.slice(1);
  }
  if (cps.length === 0) return null;
  if (cps.length === 1) {
    const before = codePointBefore(text, start);
    const after = codePointAt(text, run.end);
    if (!isAsciiOrCjkLetter(before) || !isAsciiOrCjkLetter(after)) return null;
  }
  const trimmed: Run = { ...run, start, cps };
  const decoded = decodeZeroWidth(text.slice(start, run.end)) ?? undefined;
  return detection(text, trimmed, 'zero-width', 'certain', decoded);
}

function judgeFormat(text: string, run: Run): Detection | null {
  const before = codePointBefore(text, run.start);
  const after = codePointAt(text, run.end);
  const only = (pred: (cp: number) => boolean): boolean => run.cps.every(pred);
  if (run.cps.length === 1) {
    const cp = run.cps[0] ?? 0;
    if (cp === SOFT_HYPHEN || cp === BRAILLE_BLANK) return null;
    if ((cp === 0x115f || cp === 0x1160) && (isHangulJamo(before) || isHangulJamo(after)))
      return null;
    if (cp >= 0x180b && cp <= 0x180f && isMongolian(before)) return null;
  }
  if (only((cp) => cp === BRAILLE_BLANK) && (isBraillePattern(before) || isBraillePattern(after)))
    return null;
  if (only((cp) => cp === 0x115f || cp === 0x1160) && (isHangulJamo(before) || isHangulJamo(after)))
    return null;
  return detection(text, run, 'invisible-format', only(rendersBlank) ? 'likely' : 'certain');
}

function detection(
  text: string,
  run: Run,
  technique: Technique,
  hiddenness: Hiddenness,
  decoded?: string,
): Detection {
  const d: Detection = {
    technique,
    hiddenness,
    start: run.start,
    end: run.end,
    cps: run.cps,
    payload: text.slice(run.start, run.end),
    textLength: decoded ? nonSpaceLength(decoded) : run.cps.length,
  };
  if (decoded) d.decoded = decoded;
  return d;
}

function toFinding(
  text: string,
  d: Detection,
  ctx: UnicodeScanContext,
  lines: LineIndex | undefined,
): Finding {
  const ownHits = matchPhrases(d.decoded ?? d.payload);
  const splitHits = ownHits.length === 0 ? d.splitHits : undefined;
  const phraseHits = splitHits ?? ownHits;
  const { technique, textLength } = d;
  let rating = rate({ technique, hiddenness: d.hiddenness, phraseHits: ownHits, textLength });
  if (splitHits) {
    // The characters are invisible, but the instruction they interrupt can be read on the page.
    const split = rate({ technique, hiddenness: 'possible', phraseHits: splitHits, textLength });
    if (split.score > rating.score) rating = split;
  }
  const location: Location = {};
  if (ctx.part !== undefined) location.part = ctx.part;
  if (ctx.page !== undefined) location.page = ctx.page;
  if (ctx.rect !== undefined) location.rect = ctx.rect;
  location.offset = (ctx.baseOffset ?? 0) + d.start;
  location.length = d.end - d.start;
  if (lines) Object.assign(location, lines.at(d.start));
  const finding: Finding = {
    id: ctx.idFactory(),
    technique: d.technique,
    severity: rating.severity,
    hiddenness: d.hiddenness,
    score: rating.score,
    location,
    text: contextBefore(text, d.start) + text.slice(d.start, d.end) + contextAfter(text, d.end),
    evidence: [
      { method: 'codepoint', metrics: { codepoints: codepointList(d.cps), count: d.cps.length } },
    ],
    phraseHits,
    notes: rating.notes,
  };
  if (d.decoded !== undefined) finding.decoded = d.decoded;
  return finding;
}

const isLineBreak = (cp: number): boolean => cp === 0x0a || cp === 0x0d;

/** Up to CONTEXT_CHARS visible code points before start, stopping at a line break. */
function contextBefore(text: string, start: number): string {
  let i = start;
  let visible = 0;
  for (let steps = 0; i > 0 && visible < CONTEXT_CHARS && steps < CONTEXT_CHARS * 4; steps++) {
    const cp = codePointBefore(text, i);
    if (isLineBreak(cp)) break;
    i -= cp > 0xffff ? 2 : 1;
    if (classify(cp) === null) visible++;
  }
  return text.slice(i, start);
}

function contextAfter(text: string, end: number): string {
  let i = end;
  let visible = 0;
  for (
    let steps = 0;
    i < text.length && visible < CONTEXT_CHARS && steps < CONTEXT_CHARS * 4;
    steps++
  ) {
    const cp = codePointAt(text, i);
    if (isLineBreak(cp)) break;
    i += cp > 0xffff ? 2 : 1;
    if (classify(cp) === null) visible++;
  }
  return text.slice(end, i);
}

/**
 * Unicode Tag characters → ASCII: U+E0020–E007E map to ' '–'~' (U+E0041 → 'A'), the tag forms of TAB, LF and
 * CR map to whitespace (encoders such as "ASCII Smuggler" use them), every other character is dropped
 * (including U+E0001 LANGUAGE TAG and U+E007F CANCEL TAG).
 */
export function decodeTagChars(s: string): string {
  let out = '';
  for (const cp of codePoints(s)) {
    const ascii = cp - 0xe0000;
    if ((ascii >= 0x20 && ascii <= 0x7e) || ascii === 0x09 || ascii === 0x0a || ascii === 0x0d) {
      out += String.fromCharCode(ascii);
    }
  }
  return out;
}

const LENIENT_UTF8 = new TextDecoder('utf-8');
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Variation-selector byte smuggling: VS1–16 (U+FE00–FE0F) encode bytes 0–15, VS17–256 (U+E0100–E01EF)
 * encode bytes 16–255. Returns the UTF-8 decoded string, or null when fewer than 2 selectors are present.
 * Other characters are ignored; invalid UTF-8 decodes to U+FFFD.
 */
export function decodeVariationSelectors(s: string): string | null {
  const bytes: number[] = [];
  for (const cp of codePoints(s)) {
    if (cp >= 0xfe00 && cp <= 0xfe0f) bytes.push(cp - 0xfe00);
    else if (cp >= 0xe0100 && cp <= 0xe01ef) bytes.push(cp - 0xe0100 + 16);
  }
  if (bytes.length < 2) return null;
  return LENIENT_UTF8.decode(Uint8Array.from(bytes));
}

/** [zero, one] bit symbols, tried in order. */
const ZERO_WIDTH_SCHEMES: readonly (readonly [number, number])[] = [
  [0x200b, 0x200c],
  [0x200c, 0x200d],
];

/**
 * Zero-width binary: ZWSP/ZWNJ (and variants) as bits. Tries common schemes
 * (U+200B=0/U+200C=1 and U+200C=0/U+200D=1, 8 bits per char) and returns printable UTF-8 text or null.
 * A third zero-width character, when present, is read as a separator: groups that are multiples of 8 bits
 * are bytes, shorter groups are one code point each.
 */
export function decodeZeroWidth(s: string): string | null {
  const cps = codePoints(s).filter((cp) => classify(cp) === 'zw');
  if (cps.length < 8) return null;
  for (const [zero, one] of ZERO_WIDTH_SCHEMES) {
    const decoded = decodeBits(cps, zero, one);
    if (decoded !== null && isPrintable(decoded)) return decoded;
  }
  return null;
}

function decodeBits(cps: readonly number[], zero: number, one: number): string | null {
  const separators = new Set(cps.filter((cp) => cp !== zero && cp !== one));
  if (separators.size > 1) return null;
  const groups: string[] = [];
  let bits = '';
  for (const cp of cps) {
    if (cp === zero) bits += '0';
    else if (cp === one) bits += '1';
    else if (bits) {
      groups.push(bits);
      bits = '';
    }
  }
  if (bits) groups.push(bits);
  if (groups.length === 0) return null;
  if (groups.every((g) => g.length % 8 === 0)) return utf8FromBits(groups.join(''));
  if (separators.size === 0 || !groups.every((g) => g.length <= 21)) return null;
  let out = '';
  for (const g of groups) {
    const p = Number.parseInt(g, 2);
    if (p > 0x10ffff || (p >= 0xd800 && p <= 0xdfff)) return null;
    out += String.fromCodePoint(p);
  }
  return out;
}

function utf8FromBits(bits: string): string | null {
  const bytes = new Uint8Array(bits.length / 8);
  for (let k = 0; k < bytes.length; k++)
    bytes[k] = Number.parseInt(bits.slice(k * 8, k * 8 + 8), 2);
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    return null;
  }
}

/** Control, format, unassigned and private-use characters other than TAB, LF and CR. */
const UNPRINTABLE = /[^\P{C}\t\n\r]/u;
const REPLACEMENT_CHAR = String.fromCodePoint(0xfffd);

function isPrintable(s: string): boolean {
  return /[\p{L}\p{N}]/u.test(s) && !UNPRINTABLE.test(s) && !s.includes(REPLACEMENT_CHAR);
}

function printableRatio(s: string): number {
  const chars = [...s];
  if (chars.length === 0) return 0;
  const ok = chars.filter((ch) => ch !== REPLACEMENT_CHAR && !UNPRINTABLE.test(ch)).length;
  return ok / chars.length;
}

/**
 * Removes every invisible / format character (but keeps legit IVS after Han ideographs).
 * The braille blank U+2800 is kept: it renders as a space-like cell.
 */
export function stripInvisible(s: string): string {
  let out = '';
  let prev = -1;
  for (let i = 0; i < s.length; ) {
    const cp = s.codePointAt(i) ?? 0;
    const size = cp > 0xffff ? 2 : 1;
    const cls = classify(cp);
    const keep = cls === null || cp === BRAILLE_BLANK || (cls === 'vs' && prev >= 0 && isHan(prev));
    if (keep) out += s.slice(i, i + size);
    prev = cls === null ? cp : -1;
    i += size;
  }
  return out;
}

/** 1-based line/column of a UTF-16 offset. Columns count code points; LF, CRLF and CR end a line. */
export function lineColumnAt(text: string, offset: number): { line: number; column: number } {
  return new LineIndex(text).at(offset);
}
