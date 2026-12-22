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

/** Fallback readings of the normalized text, tried for a rule only when the text itself does not match. */
function variants(norm: string): string[] {
  const out: string[] = [];
  const joined = norm.replace(LETTER_HYPHEN, '');
  if (joined !== norm) out.push(joined);
  const collapsed = norm.replace(SPACED_LETTERS, (m) => m.replace(/ /g, ''));
  if (collapsed !== norm) out.push(collapsed);
  return out;
}

/** All rule hits on the normalized text. One hit per rule (first match). */
export function matchPhrases(
  text: string,
  rules: readonly PhraseRule[] = PHRASE_RULES,
): PhraseHit[] {
  const norm = normalizeForMatch(text);
  if (!norm) return [];
  const hits: PhraseHit[] = [];
  const alternatives = variants(norm);
  for (const rule of rules) {
    let m = rule.pattern.exec(norm);
    for (let k = 0; !m && k < alternatives.length; k++)
      m = rule.pattern.exec(alternatives[k] ?? '');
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
