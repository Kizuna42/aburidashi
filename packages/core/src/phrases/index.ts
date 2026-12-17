import type { PhraseCategory, PhraseHit, PhraseRule } from '../types';
import { PHRASE_RULES } from './rules';

export { PHRASE_RULES };

const INVISIBLE =
  /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFF8]|\uDB40[\uDC00-\uDDEF]/g;
const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー々〆〤、。「」『』（）！？・';
const CJK_GAP = new RegExp(`([${CJK}])\\s+(?=[${CJK}])`, 'gu');

/** NFKC, lower-case, strip invisible chars, collapse whitespace, drop spaces between CJK characters. */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .replace(INVISIBLE, '')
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
