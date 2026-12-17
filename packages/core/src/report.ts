import { z } from 'zod';
import type { Lang, ScanResult } from './types';

/** zod schema of the exported JSON report (schema id 'aburidashi.report/v1'). */
export const ReportV1Schema = z.object({
  schema: z.literal('aburidashi.report/v1'),
  engine: z.string(),
  generatedAt: z.string(),
  file: z.object({ name: z.string(), size: z.number(), kind: z.string(), sha256: z.string() }),
  summary: z.object({
    counts: z.object({
      critical: z.number(),
      high: z.number(),
      medium: z.number(),
      info: z.number(),
    }),
    aiOnlyChars: z.number(),
    totalChars: z.number(),
  }),
  findings: z.array(
    z.object({
      id: z.string(),
      technique: z.string(),
      severity: z.enum(['critical', 'high', 'medium', 'info']),
      hiddenness: z.enum(['certain', 'likely', 'possible']),
      score: z.number(),
      location: z.record(z.string(), z.unknown()),
      text: z.string(),
      decoded: z.string().optional(),
      phraseCategories: z.array(z.string()),
      notes: z.array(z.string()),
    }),
  ),
  coverage: z.array(
    z.object({ check: z.string(), status: z.string(), detail: z.string().optional() }),
  ),
  disclaimer: z.string(),
});
export type ReportV1 = z.infer<typeof ReportV1Schema>;

/** ScanResult → ReportV1. redact: replace finding text/decoded after the first 12 chars with '█' of the same length. */
export function toReportV1(
  result: ScanResult,
  opts: { redact: boolean; generatedAt: string; lang: Lang },
): ReportV1 {
  throw new Error('not implemented');
}

/** Human-readable Markdown report in ja or en, with a coverage table and the "not found ≠ safe" disclaimer. */
export function reportToMarkdown(report: ReportV1, lang: Lang): string {
  throw new Error('not implemented');
}
