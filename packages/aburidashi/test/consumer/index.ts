/** Uses the package as another project would, by its name. Only type-checked (tsconfig.*.json). */
import { type Finding, type Report, ScanError, type ScanErrorCode, scan } from 'aburidashi';
import manifest from 'aburidashi/package.json' with { type: 'json' };

export const version: string = manifest.version;

export async function worst(name: string, bytes: Buffer): Promise<Finding | ScanErrorCode> {
  try {
    const report: Report = await scan(
      { name, bytes },
      { timeoutMs: 1000, signal: new AbortController().signal },
    );
    const complete: boolean = report.summary.complete;
    if (!complete) console.log(report.summary.incompleteChecks.join());
    const rule: string | undefined = report.findings[0]?.phraseRules?.[0];
    console.log(rule, report.findings[0]?.evidence?.[0]?.metrics.inkRatio);
    return report.findings[0] as Finding;
  } catch (error) {
    if (error instanceof ScanError) return error.code;
    throw error;
  }
}

// @ts-expect-error a path is not enough: the caller reads the file
void scan('file.pdf');
