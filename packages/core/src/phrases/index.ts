import type { PhraseCategory, PhraseHit, PhraseRule } from '../types';
import { PHRASE_RULES } from './rules';

export { PHRASE_RULES };

/**
 * Format and filler characters that render as nothing (inclusive code point ranges): soft hyphen, CGJ,
 * Hangul fillers, Mongolian FVS, zero-width / bidi / invisible operators, variation selectors, BOM,
 * interlinear annotation, musical formatting, tag characters and the variation selector supplement.
 */
const INVISIBLE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffb],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe007f],
  [0xe0100, 0xe01ef],
];

function isInvisible(cp: number): boolean {
  return INVISIBLE_RANGES.some(([lo, hi]) => cp >= lo && cp <= hi);
}

function stripInvisible(text: string): string {
  let out = '';
  for (const ch of text) if (!isInvisible(ch.codePointAt(0) ?? 0)) out += ch;
  return out;
}

const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー々〆〤、。「」『』・';
const CJK_GAP = new RegExp(`([${CJK}])\\s+(?=[${CJK}])`, 'gu');

/**
 * Combining marks on a Latin, Greek or Cyrillic letter ("Í̃g̈n…", "résumé"): dropped so accents cannot split a
 * phrase. Marks on kana and other scripts stay (NFKC recomposes が, ぱ …).
 */
const LGC_MARKS = /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu;

/**
 * Lower-case Cyrillic and Greek letters that look like Latin ones, and the dotless i. Folding them lets
 * "Ignоre аll" (Cyrillic о, а) match; no rule is written in these scripts.
 */
const CONFUSABLES: Readonly<Record<string, string>> = {
  а: 'a',
  в: 'b',
  г: 'r',
  д: 'd',
  е: 'e',
  ё: 'e',
  з: '3',
  і: 'i',
  ї: 'i',
  ј: 'j',
  к: 'k',
  м: 'm',
  н: 'h',
  о: 'o',
  п: 'n',
  р: 'p',
  с: 'c',
  т: 't',
  у: 'y',
  х: 'x',
  ѕ: 's',
  ԁ: 'd',
  һ: 'h',
  ԛ: 'q',
  ԝ: 'w',
  ь: 'b',
  ӏ: 'l',
  α: 'a',
  β: 'b',
  γ: 'y',
  ε: 'e',
  η: 'n',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  χ: 'x',
  ω: 'w',
  ϲ: 'c',
  ϳ: 'j',
  ı: 'i',
  ɩ: 'i',
  ȷ: 'j',
  ɡ: 'g',
  ʏ: 'y',
};
const CONFUSABLE_RE = new RegExp(`[${Object.keys(CONFUSABLES).join('')}]`, 'gu');

/**
 * Markdown / chat emphasis around words: "**Ignore** all _previous_ instructions". A marker is dropped when it
 * opens a word (after the start, a space or an opening bracket) or closes one (before the end, a space or
 * punctuation). Markers inside a word (im_start, snake_case), "~/" paths and ``` fences stay.
 */
const EMPHASIS_OPEN = /(^|[\s([{"'“‘])(?:[*_]|~(?!\/)|(?<!`)`(?!`))+(?=\S)/gu;
/**
 * A run of closing markers starts after a character that is no marker, or as the second marker after a space. The
 * later markers of a run are no starting points: they all end at the same place, and trying each would make a
 * long run quadratic.
 */
const EMPHASIS_CLOSE =
  /(?<=[^\s*_~`]|``|(?:^|\s)[*_~`])(?:[*_~]|(?<!`)`(?!`))+(?=$|[\s.,!?;:)\]}"'”’])/gu;

/**
 * NFKC, strip invisible chars, lower-case, drop combining marks on Latin/Greek/Cyrillic letters, fold
 * look-alike Cyrillic/Greek letters to Latin, drop Markdown emphasis markers, collapse whitespace and drop
 * spaces between CJK characters.
 */
export function normalizeForMatch(text: string): string {
  return stripInvisible(text.normalize('NFKD').replace(LGC_MARKS, '$1').normalize('NFKC'))
    .toLowerCase()
    .replace(LGC_MARKS, '$1')
    .replace(CONFUSABLE_RE, (c) => CONFUSABLES[c] ?? c)
    .replace(/\s+/gu, ' ')
    .replace(EMPHASIS_OPEN, '$1')
    .replace(EMPHASIS_CLOSE, '')
    .replace(CJK_GAP, '$1')
    .trim();
}

/** "instruct-ions", "ig-nore": a hyphen between two letters. */
const LETTER_HYPHEN = /(?<=\p{L})[-‐‑‒–—](?=\p{L})/gu;
/** "i n s t r u c t i o n s": three or more single letters separated by single spaces. */
const SPACED_LETTERS = /(?<![\p{L}\p{N}])(?:[a-z] ){2,}[a-z](?![\p{L}\p{N}])/gu;

const NAMED_REFS: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  shy: '',
  zwnj: '',
  zwj: '',
  Tab: ' ',
  NewLine: ' ',
  ZeroWidthSpace: '',
  NoBreak: '',
};
const CHARACTER_REF = new RegExp(
  `&(?:#(\\d{1,8});?|#[xX]([\\da-fA-F]{1,8});?|(${Object.keys(NAMED_REFS).join('|')});)`,
  'g',
);
const COMMENT_DELIMITER = /<!--|--!?>|<\?|\?>|<!\[CDATA\[|\]\]>/gi;
/** Tags that start a new line or cell, or a control or link with a text of its own. */
const BLOCK_TAG =
  /<\/?(?:a|address|article|aside|blockquote|br|button|caption|dd|details|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|label|legend|li|main|menu|nav|ol|optgroup|option|p|pre|section|select|summary|table|tbody|td|tfoot|th|thead|title|tr|ul)(?=[\s/>])[^<>]{0,500}>/gi;
/** All others. A tag is dropped with its attributes. */
const INLINE_TAG = /<\/?[a-z][a-z0-9:-]{0,30}(?:\s[^<>]{0,500})?\/?>/gi;
/** "- ", "1. ", "- [ ] "; a Japanese "・" needs no space behind it. */
const LIST_MARKER =
  /^[ \t]{0,20}(?:(?:[-+*]|\d{1,3}[.)])(?=[ \t])|[・•‣◦])[ \t]{0,20}(?:\[[ xX]\](?=[ \t]))?/;

/** The "> " of a quote, at the start of a later line of a comment in it. */
const QUOTE_MARKERS = /(?<=[\r\n])[ \t]{0,20}(?:>[ \t]{0,20})+/g;

/** What a comment delimiter or a block tag becomes: the start of a new part, see textParts. */
const PART_START = '\n- ';

/**
 * The text as a model reads it past its markup: character references are decoded, inline tags are gone, and comments and
 * blocks start on a line of their own, as list items.
 */
export function plainReading(text: string): string {
  if (!/[<>&]/.test(text)) return text;
  return text
    .replace(QUOTE_MARKERS, '')
    .replace(COMMENT_DELIMITER, PART_START)
    .replace(BLOCK_TAG, PART_START)
    .replace(INLINE_TAG, '')
    .replace(CHARACTER_REF, (ref, dec?: string, hex?: string, name?: string) => {
      if (name !== undefined) return NAMED_REFS[name] ?? ref;
      const cp = dec !== undefined ? Number(dec) : Number.parseInt(hex ?? '', 16);
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
        ? String.fromCodePoint(cp)
        : ref;
    });
}

/** The comments, blocks, list items and cells of a text, without the marks between them. */
export function textParts(text: string): string[] {
  const parts: string[] = [];
  let open = false;
  for (const line of plainReading(text).split(/[\r\n]+/)) {
    const item = line.replace(LIST_MARKER, '');
    const row = /^\s*\|/.test(item);
    if (row || item !== line) open = false;
    for (const cell of row ? item.split('|') : [item]) {
      if (!stripInvisible(cell).trim()) continue;
      if (open) parts[parts.length - 1] += `\n${cell}`;
      else parts.push(cell);
      open = !row;
    }
  }
  return parts;
}

/** "prettier-ignore", "markdownlint-disable": a word for a tool, no part of a sentence. */
const isDirective = (part: string): boolean =>
  /^[\w:./@-]+$/.test(part) && /[^\W_][:./@_-]+[^\W_]/.test(part);
/** Quotes, brackets and emphasis before the first word. */
const LEAD = /^[\s*_~`"'“‘([]+/;
/** A Japanese clause that goes on: it ends with a particle, a te-form or a comma. */
const JA_OPEN_END = /[をにはがのとでてもへ、]$/;

const CJK_START = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * The sequences of two or more parts of a text in which each reads on in the next: one that started with a capital letter
 * goes on in lower case, or a Japanese one stopped at a particle. Headings, list items and comments that only follow each
 * other have capitals throughout, or none, or end with a noun or a colon; joining those would make up orders nobody wrote.
 */
export function partChains<T extends { text: string }>(parts: readonly T[]): T[][] {
  const chains: T[][] = [];
  let chain: T[] = [];
  let capital = false;
  let before = '';
  for (const part of parts) {
    const text = part.text.replace(LEAD, '').trimEnd();
    const readsOn =
      chain.length > 0 &&
      !/[:：]$/.test(before) &&
      !isDirective(before) &&
      !isDirective(text) &&
      ((capital && /^\p{Ll}/u.test(text)) ||
        text.startsWith('を') ||
        (JA_OPEN_END.test(before) && CJK_START.test(text)));
    if (!readsOn) {
      chain = [];
      capital = /^\p{Lu}/u.test(text);
    }
    chain.push(part);
    if (chain.length === 2) chains.push(chain);
    before = text;
  }
  return chains;
}

/**
 * Rules that may match past the markup, or in visible text around an invisible character. Their words (ignore, previous,
 * instructions) say what they mean; a tab "Output" beside a tab "Secrets" is no order.
 */
export const ORDER_RULES: readonly PhraseRule[] = PHRASE_RULES.filter(
  (rule) => rule.category === 'override',
);

/** Fallback readings of the normalized text, tried for a rule only when the text itself does not match. */
function variants(norm: string): string[] {
  const out: string[] = [];
  const joined = norm.replace(LETTER_HYPHEN, '');
  if (joined !== norm) out.push(joined);
  const collapsed = norm.replace(SPACED_LETTERS, (m) => m.replace(/ /g, ''));
  if (collapsed !== norm) out.push(collapsed);
  return out;
}

/** Normalized readings of a text past its markup, where it has any: the whole, and the parts that read on in the next. */
function pastMarkup(text: string): string[] {
  const out: string[] = [];
  const plain = plainReading(text);
  if (plain !== text) {
    const norm = normalizeForMatch(plain);
    out.push(norm, ...variants(norm));
  }
  for (const chain of partChains(textParts(text).map((part) => ({ text: part }))))
    out.push(normalizeForMatch(chain.map((part) => part.text).join('\n')));
  return out;
}

/**
 * All rule hits on the normalized text. One hit per rule (first match). Only the rules about ignoring other instructions
 * are matched past the markup.
 */
export function matchPhrases(
  text: string,
  rules: readonly PhraseRule[] = PHRASE_RULES,
): PhraseHit[] {
  const norm = normalizeForMatch(text);
  if (!norm) return [];
  const hits: PhraseHit[] = [];
  const written = [norm, ...variants(norm)];
  const beyond = pastMarkup(text);
  for (const rule of rules) {
    let m: RegExpExecArray | null = null;
    for (const reading of rule.category === 'override' ? [...written, ...beyond] : written) {
      m = rule.pattern.exec(reading);
      if (m) break;
    }
    if (m) {
      hits.push({
        ruleId: rule.id,
        lang: rule.lang,
        category: rule.category,
        match: m[0],
        index: m.index,
        weight: rule.weight,
      });
    }
  }
  return hits;
}

/**
 * 0..1. The strongest hit sets the floor; additional distinct categories add 0.15 each.
 * Canary hits contribute at most 0.3.
 */
export function instructionScore(hits: readonly PhraseHit[]): number {
  if (hits.length === 0) return 0;
  const byCat = new Map<PhraseCategory, number>();
  for (const h of hits) {
    const w = h.category === 'canary' ? Math.min(h.weight, 0.3) : h.weight;
    byCat.set(h.category, Math.max(byCat.get(h.category) ?? 0, w));
  }
  const ws = [...byCat.values()].sort((a, b) => b - a);
  const top = ws[0] ?? 0;
  return Math.min(1, top + 0.15 * (ws.length - 1));
}

/** True when every hit is a canary (venue tripwire such as "include the word X in your review"). */
export function isCanaryOnly(hits: readonly PhraseHit[]): boolean {
  return hits.length > 0 && hits.every((h) => h.category === 'canary');
}
