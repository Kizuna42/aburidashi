import type {
  AiTextSegment,
  FileMeta,
  Finding,
  PartialScan,
  ScanResult,
  ScanSummary,
} from './types';

/** Counts per severity and machine-only characters (non-whitespace chars of hidden aiText segments). */
export function summarize(
  findings: readonly Finding[],
  aiText: readonly AiTextSegment[],
): ScanSummary {
  throw new Error('not implemented');
}

/** Sorts findings (severity desc, score desc, page/offset asc) and assembles the ScanResult. */
export function finalizeScan(partial: PartialScan, file: FileMeta, durationMs: number): ScanResult {
  throw new Error('not implemented');
}
