import type { Finding, Report, Severity } from '../index';
import type { FailOn } from './args';

export const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  critical: 3,
  high: 2,
  medium: 1,
  info: 0,
};

export type FileResult =
  | { path: string; status: 'scanned'; report: Report; introduced?: string[] }
  | { path: string; status: 'failed'; error: { code: string; message: string } };

export type Verdict =
  | { verdict: 'findings'; exitCode: 1 }
  | { verdict: 'incomplete'; exitCode: 3 }
  | { verdict: 'below-threshold'; exitCode: 0 };

/** The findings that count: all of them, or with --since the introduced ones. */
export function countedFindings(file: FileResult): Finding[] {
  if (file.status === 'failed') return [];
  const { findings } = file.report;
  if (!file.introduced) return findings;
  const introduced = new Set(file.introduced);
  return findings.filter((f) => introduced.has(f.id));
}

/** Exit code 1 goes before 3: a finding is certain, whatever else could not be read. */
export function decide(
  files: readonly FileResult[],
  { failOn, accept }: { failOn: FailOn; accept: readonly string[] },
): Verdict {
  if (failOn !== 'never') {
    const reached = (f: Finding) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[failOn];
    if (files.some((file) => countedFindings(file).some(reached))) {
      return { verdict: 'findings', exitCode: 1 };
    }
  }
  const incomplete = files.some(
    (file) =>
      file.status === 'failed' ||
      file.report.summary.incompleteChecks.some((check) => !accept.includes(check)),
  );
  return incomplete
    ? { verdict: 'incomplete', exitCode: 3 }
    : { verdict: 'below-threshold', exitCode: 0 };
}
