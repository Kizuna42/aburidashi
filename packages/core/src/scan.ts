import type {
  AiTextSegment,
  FileMeta,
  Finding,
  PartialScan,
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

/** Sorts findings (severity desc, score desc, page/offset asc) and assembles the ScanResult. */
export function finalizeScan(partial: PartialScan, file: FileMeta, durationMs: number): ScanResult {
  const findings = [...partial.findings].sort(compareFindings);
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
