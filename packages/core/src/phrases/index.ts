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

/** NFKC, strip invisible chars, lower-case, collapse whitespace, drop spaces between CJK characters. */
export function normalizeForMatch(text: string): string {
  return stripInvisible(text.normalize('NFKC'))
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(CJK_GAP, '$1')
    .trim();
}

/** All rule hits on the normalized text. One hit per rule (first match). */
export function matchPhrases(
  text: string,
  rules: readonly PhraseRule[] = PHRASE_RULES,
): PhraseHit[] {
  const norm = normalizeForMatch(text);
  if (!norm) return [];
  const hits: PhraseHit[] = [];
  for (const rule of rules) {
    const m = rule.pattern.exec(norm);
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
