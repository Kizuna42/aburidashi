import type { PhraseRule } from '../types';
import { EN_RULES } from './rules-en';
import { JA_RULES } from './rules-ja';

/**
 * Instruction-likeness dictionary. Patterns run on normalizeForMatch(text):
 * NFKC, lower-case, invisible characters removed, whitespace collapsed to one space,
 * and spaces BETWEEN two CJK characters removed. Write Japanese patterns without spaces.
 *
 * Weights: strong imperatives aimed at a model 0.6–0.9, softer or descriptive cues 0.3–0.5,
 * canaries 0.3. Rules must be instruction-shaped; topic words alone never match.
 */
export const PHRASE_RULES: readonly PhraseRule[] = [...JA_RULES, ...EN_RULES];
