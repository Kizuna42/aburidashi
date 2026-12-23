import { normalizeForMatch, ORDER_RULES, PHRASE_RULES, partChains, textParts } from './phrases';
import { rate } from './severity';
import type {
  AiTextSegment,
  FileMeta,
  Finding,
  PartialScan,
  PhraseHit,
  PhraseRule,
  ScanResult,
  ScanSummary,
  Severity,
} from './types';
import { ENGINE_VERSION } from './version';

const SEVERITY_RANK: Record<Severity, number> = { critical: 3, high: 2, medium: 1, info: 0 };
const WHITESPACE = /\p{White_Space}+/gu;

/**
 * Counts code points that are not Unicode White_Space. U+3000 (ideographic space) is whitespace; zero-width
 * and tag characters are not, so they count: a machine reads every one of them.
 */
function countNonWhitespace(text: string): number {
  let n = 0;
  for (const _codePoint of text.replace(WHITESPACE, '')) n++;
  return n;
}

/** Counts per severity and machine-only characters (non-whitespace chars of hidden aiText segments). */
export function summarize(
  findings: readonly Finding[],
  aiText: readonly AiTextSegment[],
): ScanSummary {
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  let aiOnlyChars = 0;
  let totalChars = 0;
  for (const seg of aiText) {
    const n = countNonWhitespace(seg.text);
    totalChars += n;
    if (seg.hidden) aiOnlyChars += n;
  }
  return { counts, aiOnlyChars, totalChars };
}

/** Missing positions sort after present ones (document-level findings follow page/offset findings). */
function byPosition(a: number | undefined, b: number | undefined): number {
  return (a ?? Number.POSITIVE_INFINITY) - (b ?? Number.POSITIVE_INFINITY) || 0;
}

function compareFindings(a: Finding, b: Finding): number {
  return (
    SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
    b.score - a.score ||
    byPosition(a.location.page, b.location.page) ||
    byPosition(a.location.offset, b.location.offset)
  );
}

const CJK_EDGE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆〤、。「」『』・]/u;

/** "[//]: # (text)" and its variants: a definition whose title, or else label, carries a comment. */
const REF_COMMENT =
  /^\s*\[([^\]]{0,999})\]:\s*(?:<[^<>\r\n]*>|[^\s<]\S*)(?:\s+["'(]([\s\S]*)["')])?\s*$/;

interface Piece {
  text: string;
  /** The findings that the text belongs to. */
  ids: string[];
}

/** The comments, blocks and list items of the hidden text, without the marks between them. */
function hiddenParts(hidden: readonly Piece[]): Piece[] {
  return hidden.flatMap(({ text, ids }) => {
    const definition = REF_COMMENT.exec(text);
    const body = definition ? (definition[2] ?? definition[1] ?? '') : text;
    return textParts(body).map((part) => ({ text: part, ids }));
  });
}

interface JoinedText {
  text: string;
  pieces: { start: number; end: number; ids: string[] }[];
}

/** Pieces of hidden text as one normalized text. */
function joinPieces(hidden: readonly Piece[]): JoinedText {
  const pieces: JoinedText['pieces'] = [];
  let joined = '';
  /** Last character of joined. Reading it from the growing string would copy the string for every segment. */
  let tail = '';
  for (const { text, ids } of hidden) {
    const norm = normalizeForMatch(text);
    if (!norm) continue;
    const gap = joined && !(CJK_EDGE.test(tail) && CJK_EDGE.test(norm[0] ?? '')) ? ' ' : '';
    joined += gap;
    pieces.push({ start: joined.length, end: joined.length + norm.length, ids });
    joined += norm;
    tail = norm.at(-1) ?? '';
  }
  return { text: joined, pieces };
}

/**
 * An instruction split across hidden findings ("Ignore all previous" on page 1, "instructions …" on page 2, or
 * one hidden word per line) reaches the model whole: extractors concatenate the hidden text. The hidden aiText
 * segments are joined in reading order and matched again. So are the comments, blocks and list items in them that read on
 * in the next one, for the rules that tell a model to drop its instructions. A hit that spans two or more findings is
 * added to each of them and they are re-rated (never downgraded). Returns new finding objects; the input is unchanged.
 */
export function joinSplitInstructions(
  findings: readonly Finding[],
  aiText: readonly AiTextSegment[],
): Finding[] {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const hidden = aiText
    .filter((seg) => seg.hidden && seg.findingIds.length > 0)
    .map((seg) => ({ text: seg.text, ids: seg.findingIds }));
  if (hidden.length < 2) return [...findings];
  const added = new Map<string, PhraseHit[]>();
  const collect = ({ text, pieces }: JoinedText, rules: readonly PhraseRule[]): void => {
    for (const rule of rules) {
      const m = rule.pattern.exec(text);
      if (!m) continue;
      const to = m.index + m[0].length;
      const spanned = pieces.filter((p) => p.start < to && p.end > m.index);
      const ids = new Set(spanned.flatMap((p) => p.ids));
      if (spanned.length < 2 || ids.size < 2) continue;
      const hit: PhraseHit = {
        ruleId: rule.id,
        lang: rule.lang,
        category: rule.category,
        match: m[0],
        index: m.index,
        weight: rule.weight,
      };
      for (const id of ids) {
        const known = [...(byId.get(id)?.phraseHits ?? []), ...(added.get(id) ?? [])];
        if (!byId.has(id) || known.some((h) => h.ruleId === rule.id)) continue;
        added.set(id, [...(added.get(id) ?? []), hit]);
      }
    }
  };
  collect(joinPieces(hidden), PHRASE_RULES);
  for (const chain of partChains(hiddenParts(hidden))) collect(joinPieces(chain), ORDER_RULES);
  if (added.size === 0) return [...findings];
  return findings.map((f) => {
    const extra = added.get(f.id);
    if (!extra) return f;
    const phraseHits = [...f.phraseHits, ...extra];
    const rating = rate({
      technique: f.technique,
      hiddenness: f.hiddenness,
      phraseHits,
      textLength: countNonWhitespace(f.decoded ?? f.text),
      text: f.text,
    });
    if (SEVERITY_RANK[rating.severity] <= SEVERITY_RANK[f.severity]) return { ...f, phraseHits };
    const notes = [...new Set([...f.notes, ...rating.notes])];
    return {
      ...f,
      phraseHits,
      severity: rating.severity,
      score: Math.max(f.score, rating.score),
      notes,
    };
  });
}

/**
 * Joins instructions split across hidden findings (joinSplitInstructions), sorts findings (severity desc,
 * score desc, page/offset asc) and assembles the ScanResult.
 */
export function finalizeScan(partial: PartialScan, file: FileMeta, durationMs: number): ScanResult {
  const findings = joinSplitInstructions(partial.findings, partial.aiText).sort(compareFindings);
  return {
    schema: 'aburidashi.scan/v1',
    engine: ENGINE_VERSION,
    file,
    findings,
    aiText: partial.aiText,
    summary: summarize(findings, partial.aiText),
    coverage: partial.coverage,
    ...(partial.pages ? { pages: partial.pages } : {}),
    view: partial.view,
    durationMs: Math.max(0, Math.round(durationMs)),
  };
}
