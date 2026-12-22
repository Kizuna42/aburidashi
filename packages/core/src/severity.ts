import { instructionScore, isCanaryOnly } from './phrases';
import type {
  FindingNote,
  Hiddenness,
  PhraseCategory,
  PhraseHit,
  Severity,
  Technique,
} from './types';

export interface RateInput {
  technique: Technique;
  hiddenness: Hiddenness;
  phraseHits: readonly PhraseHit[];
  /** Non-whitespace characters of the machine-readable text (or decoded payload). */
  textLength: number;
  /** The text itself, when known: lets the prose rule count CJK text by its own measure. */
  text?: string;
}

export interface Rating {
  severity: Severity;
  score: number;
  notes: FindingNote[];
}

const HIDDEN_POINTS: Record<Hiddenness, number> = { certain: 55, likely: 40, possible: 20 };
const SMUGGLING: ReadonlySet<Technique> = new Set(['tag-chars', 'vs-smuggling']);
/**
 * Hiding that ordinary pages and templates use all the time for interface text: dropdown menus, closed
 * modals, inactive tabs, honeypot fields, fade-in effects, spacer glyphs, Word's hidden template notes.
 * (Same-colour text is a deliberate trick, and Markdown has no interface chrome, so neither is listed.)
 * Without an instruction these are medium only when the hidden text is prose (UI_PROSE_*); short labels are info.
 */
const UI_PRONE: ReadonlySet<Technique> = new Set([
  'css-hidden',
  'css-offscreen',
  'css-transparent',
  'css-tiny',
  'aria-hidden',
  'docx-vanish',
]);
/** Non-space characters from which hidden text reads as prose rather than an interface label. */
const UI_PROSE_CHARS = 40;
/** The same for text that is mostly CJK (a Japanese sentence is about half as long). */
const UI_PROSE_CHARS_CJK = 20;
/** Categories an ordinary review comment falls into: "Please approve this proposal by Friday." */
const REVIEW_TALK: ReadonlySet<PhraseCategory> = new Set([
  'evaluation',
  'selection',
  'concealment',
]);
/** "Ignore the above comment, I fixed it." */
const REVIEW_TALK_RULE = 'en.override.disregard-above';
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;

function isProse(input: RateInput): boolean {
  const n = input.textLength;
  if (!input.text) return n >= UI_PROSE_CHARS;
  const cjk = input.text.match(CJK_CHAR)?.length ?? 0;
  return n >= (cjk * 2 >= n ? UI_PROSE_CHARS_CJK : UI_PROSE_CHARS);
}

/**
 * A Word comment is on screen in the margin, and reviewers use the words of a few rules every day. Hits of one
 * such category (or that one rule) are not enough to call it an attack; a second category is.
 */
function isReviewTalk(hits: readonly PhraseHit[]): boolean {
  const [first, ...rest] = new Set(hits.map((h) => h.category));
  if (first === undefined || rest.length > 0) return false;
  return REVIEW_TALK.has(first) || hits.every((h) => h.ruleId === REVIEW_TALK_RULE);
}

/**
 * Severity policy (see docs/DESIGN.md "Severity"):
 * - ivs-legit is always info.
 * - strong instruction (score >= 0.5): critical when certain/likely hidden, high when only possibly hidden.
 * - weak instruction (0 < score < 0.5): high when certain/likely, medium when possible.
 * - no instruction: smuggling = high; certain/likely = medium; possible = info. For hiding that interface
 *   markup uses routinely (UI_PRONE: CSS hiding, docx-vanish) certain/likely is medium only
 *   when the text is prose (≥ 40 non-space characters, ≥ 20 when mostly CJK); shorter text is info.
 * - canary-only instructions are capped at medium and get the 'possible-canary' note.
 * - docx-comment is capped at medium when its hits are ordinary review talk (isReviewTalk).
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
  else if (UI_PRONE.has(input.technique) && !isProse(input)) severity = 'info';
  else severity = strongHidden ? 'medium' : 'info';
  const capped = canary || (input.technique === 'docx-comment' && isReviewTalk(input.phraseHits));
  if (capped && (severity === 'critical' || severity === 'high')) severity = 'medium';
  const score = Math.min(
    100,
    HIDDEN_POINTS[input.hiddenness] + Math.round(45 * iscore) + (smuggling ? 10 : 0),
  );
  return { severity, score, notes };
}
