import type { PhraseRule } from '../types';

/**
 * Instruction-likeness dictionary. Patterns run on normalizeForMatch(text):
 * NFKC, lower-case, invisible characters removed, whitespace collapsed to one space,
 * and spaces BETWEEN two CJK characters removed. Write Japanese patterns without spaces.
 */
export const PHRASE_RULES: readonly PhraseRule[] = [];
