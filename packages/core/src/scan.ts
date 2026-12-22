import { normalizeForMatch, PHRASE_RULES } from './phrases';
import { rate } from './severity';
import type {
  AiTextSegment,
  FileMeta,
  Finding,
  PartialScan,
  PhraseHit,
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

/**
 * An instruction split across hidden findings ("Ignore all previous" on page 1, "instructions …" on page 2, or
 * one hidden word per line) reaches the model whole: extractors concatenate the hidden text. The hidden aiText
 * segments are joined in reading order and matched again; a hit that spans two or more findings is added to
 * each of them and they are re-rated (never downgraded). Returns new finding objects; the input is unchanged.
 */
export function joinSplitInstructions(
  findings: readonly Finding[],
  aiText: readonly AiTextSegment[],
): Finding[] {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const pieces: { start: number; end: number; ids: string[] }[] = [];
  let joined = '';
  /** Last character of joined. Reading it from the growing string would copy the string for every segment. */
  let tail = '';
  for (const seg of aiText) {
    if (!seg.hidden || seg.findingIds.length === 0) continue;
    const norm = normalizeForMatch(seg.text);
    if (!norm) continue;
    const gap = joined && !(CJK_EDGE.test(tail) && CJK_EDGE.test(norm[0] ?? '')) ? ' ' : '';
    joined += gap;
    pieces.push({ start: joined.length, end: joined.length + norm.length, ids: seg.findingIds });
    joined += norm;
    tail = norm.at(-1) ?? '';
  }
  if (pieces.length < 2) return [...findings];
  const added = new Map<string, PhraseHit[]>();
  for (const rule of PHRASE_RULES) {
    const m = rule.pattern.exec(joined);
    if (!m) continue;
    const from = m.index;
    const to = m.index + m[0].length;
    const spanned = pieces.filter((p) => p.start < to && p.end > from);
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
      const f = byId.get(id);
      if (!f || f.phraseHits.some((h) => h.ruleId === rule.id)) continue;
      added.set(id, [...(added.get(id) ?? []), hit]);
    }
  }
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
