import { instructionScore, isCanaryOnly } from './phrases';
import type { FindingNote, Hiddenness, PhraseHit, Severity, Technique } from './types';

export interface RateInput {
  technique: Technique;
  hiddenness: Hiddenness;
  phraseHits: readonly PhraseHit[];
  /** Non-whitespace characters of the machine-readable text (or decoded payload). */
  textLength: number;
}

export interface Rating {
  severity: Severity;
  score: number;
  notes: FindingNote[];
}

const HIDDEN_POINTS: Record<Hiddenness, number> = { certain: 55, likely: 40, possible: 20 };
const SMUGGLING: ReadonlySet<Technique> = new Set(['tag-chars', 'vs-smuggling']);

/**
 * Severity policy (see docs/DESIGN.md "Severity"):
 * - ivs-legit is always info.
 * - strong instruction (score >= 0.5): critical when certain/likely hidden, high when only possibly hidden.
 * - weak instruction (0 < score < 0.5): high when certain/likely, medium when possible.
 * - no instruction: smuggling = high; certain/likely = medium; possible = info.
 * - canary-only instructions are capped at medium and get the 'possible-canary' note.
 * - fewer than 3 non-space characters without instruction = info (stray invisibles), except smuggling.
 */
export function rate(input: RateInput): Rating {
  const notes: FindingNote[] = [];
  if (input.technique === 'ivs-legit')
    return { severity: 'info', score: 0, notes: ['legit-variant'] };
  const iscore = instructionScore(input.phraseHits);
  const canary = isCanaryOnly(input.phraseHits);
  if (canary) notes.push('possible-canary');
  const strongHidden = input.hiddenness !== 'possible';
  const smuggling = SMUGGLING.has(input.technique);
  let severity: Severity;
  if (iscore >= 0.5) severity = strongHidden ? 'critical' : 'high';
  else if (iscore > 0) severity = strongHidden ? 'high' : 'medium';
  else if (smuggling) severity = 'high';
  else if (input.textLength < 3) severity = 'info';
  else severity = strongHidden ? 'medium' : 'info';
  if (canary && (severity === 'critical' || severity === 'high')) severity = 'medium';
  const score = Math.min(
    100,
    HIDDEN_POINTS[input.hiddenness] + Math.round(45 * iscore) + (smuggling ? 10 : 0),
  );
  return { severity, score, notes };
}
