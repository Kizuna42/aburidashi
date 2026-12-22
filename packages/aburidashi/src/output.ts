import { visibleLine } from '@aburidashi/core';
import type { Finding, Severity } from '../index';
import type { Options } from './args';
import type { NotScanned } from './files';
import { countedFindings, type FileResult, type Verdict } from './verdict';

export interface Run {
  version: string;
  options: Options;
  files: FileResult[];
  notScanned: NotScanned;
  /** Remarks about the comparison with --since. */
  notes: string[];
  verdict: Verdict;
}

const EXCERPT = 80;
const LISTED_EXTENSIONS = 10;

/**
 * Untrusted text inside a line of a terminal or a CI log. GitHub's runner also obeys the old "##[command]"
 * syntax, which works anywhere in a line, so that is broken up as well.
 */
export function safe(text: string): string {
  return visibleLine(text).replaceAll('##[', '#⟦U+0023⟧[');
}

function excerpt(f: Finding): string {
  const chars = [...(f.decoded ?? f.text)];
  return `"${safe(chars.slice(0, EXCERPT).join(''))}${chars.length > EXCERPT ? '…' : ''}"`;
}

function place(path: string, { page, line }: Finding['location']): string {
  if (typeof page === 'number') return `${safe(path)} p.${page}`;
  return typeof line === 'number' ? `${safe(path)}:${line}` : safe(path);
}

const LEVEL: Readonly<Record<Severity, string>> = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  info: 'notice',
};

function escapeData(text: string): string {
  return text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

function escapeProperty(text: string): string {
  return escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C');
}

/** A workflow command, which GitHub shows as an annotation on the line. */
function annotation(path: string, f: Finding): string {
  const properties = [`file=${escapeProperty(safe(path))}`];
  const { line, page } = f.location;
  if (typeof line === 'number') properties.push(`line=${line}`);
  properties.push(`title=${escapeProperty(`aburidashi: ${f.technique}`)}`);
  const where = typeof page === 'number' ? ` on page ${page}` : '';
  return `::${LEVEL[f.severity]} ${properties.join(',')}::${escapeData(`${f.severity}${where}: ${excerpt(f)}`)}`;
}

function counts(findings: readonly Finding[]): string {
  const n = (s: Severity) => findings.filter((f) => f.severity === s).length;
  return (['critical', 'high', 'medium', 'info'] as const).map((s) => `${n(s)} ${s}`).join(', ');
}

function notScannedLine(notScanned: NotScanned): string[] {
  if (notScanned.size === 0) return [];
  const isHtml = (ext: string) => /^\.x?html?$/.test(ext);
  const sorted = [...notScanned].sort(
    ([a, n], [b, m]) => Number(isHtml(b)) - Number(isHtml(a)) || m - n || (a < b ? -1 : 1),
  );
  const items = sorted
    .slice(0, LISTED_EXTENSIONS)
    .map(
      ([ext, n]) =>
        `${n} ${ext ? safe(ext) : 'without extension'}${isHtml(ext) ? ' (use the web app)' : ''}`,
    );
  if (sorted.length > items.length) {
    const rest = sorted.slice(items.length).reduce((sum, [, n]) => sum + n, 0);
    items.push(`${rest} of other types`);
  }
  return [`Not scanned: ${items.join(', ')}`];
}

const CONCLUSION: Readonly<Record<Verdict['verdict'], (failOn: string) => string>> = {
  findings: (failOn) => `findings at or above ${failOn}`,
  incomplete: () => 'incomplete, some content was not checked',
  'below-threshold': (failOn) =>
    failOn === 'never'
      ? 'findings do not count (--fail-on never)'
      : `no counted finding at or above ${failOn}; other hidden text may exist`,
};

function renderLines({ options, files, notScanned, notes, verdict }: Run): string {
  const { since, failOn, accept, exclude, format } = options;
  const out: string[] = [];
  const counted: Finding[] = [];
  const accepted = new Map<string, number>();
  let known = 0;
  let failed = 0;
  let incomplete = 0;
  // Otherwise info is mostly noise, such as legitimate variation sequences.
  const listInfo = since !== undefined || failOn === 'info';
  for (const file of files) {
    if (file.status === 'failed') {
      failed++;
      out.push(`FAILED ${safe(file.path)} ${safe(file.error.code)}: ${safe(file.error.message)}`);
      continue;
    }
    const findings = countedFindings(file);
    // One by one: spreading a file with 100,000 findings into the call overflows the stack.
    for (const f of findings) counted.push(f);
    known += file.report.findings.length - findings.length;
    for (const f of findings) {
      if (f.severity === 'info' && !listInfo) continue;
      out.push(
        `${f.severity.toUpperCase()} ${place(file.path, f.location)} ${f.technique} ${excerpt(f)}`,
      );
      if (format === 'github') out.push(annotation(file.path, f));
    }
    const { incompleteChecks } = file.report.summary;
    for (const check of incompleteChecks) {
      if (accept.includes(check)) {
        accepted.set(check, (accepted.get(check) ?? 0) + 1);
        continue;
      }
      const c = file.report.coverage.find((entry) => entry.check === check);
      const detail = c?.detail ? `: ${safe(c.detail)}` : '';
      out.push(`INCOMPLETE ${safe(file.path)} ${check} ${c?.status ?? 'partial'}${detail}`);
    }
    if (incompleteChecks.some((check) => !accept.includes(check))) incomplete++;
  }
  for (const note of notes) out.push(`NOTE ${safe(note)}`);
  if (out.length > 0) out.push('');
  out.push(`Scanned: ${files.length - failed}, failed: ${failed}, incomplete: ${incomplete}`);
  out.push(
    since === undefined
      ? `Findings: ${counts(counted)}`
      : `Findings added since ${safe(since)}: ${counts(counted)} (${known} more were there before)`,
  );
  if (accepted.size > 0) {
    const gaps = [...accepted].map(
      ([check, n]) => `${check} in ${n} ${n === 1 ? 'file' : 'files'}`,
    );
    out.push(`Accepted gaps: ${gaps.join(', ')}`);
  }
  if (exclude.length > 0) out.push(`Excluded: ${exclude.map(safe).join(', ')}`);
  out.push(...notScannedLine(notScanned));
  out.push(`Result: ${CONCLUSION[verdict.verdict](failOn)} (exit code ${verdict.exitCode})`);
  return `${out.join('\n')}\n`;
}

/**
 * Characters that JSON allows but a terminal or a CI log would act on; JSON.stringify() escapes only the C0
 * controls. All of them can only stand inside a string here, so the parsed value does not change.
 */
const UNSAFE_IN_JSON =
  /(?!\n)[\p{Cc}\p{Cf}\p{Variation_Selector}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]|(?<=##)\[/gu;

function escapeUnits(chars: string): string {
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    out += `\\u${chars.charCodeAt(i).toString(16).padStart(4, '0')}`;
  }
  return out;
}

function renderJson({ version, options, files, notScanned, verdict }: Run): string {
  const { failOn, accept, exclude, since } = options;
  const envelope = {
    schema: 'aburidashi.run/v1',
    version,
    options: { failOn, accept, exclude, ...(since === undefined ? {} : { since }) },
    ...verdict,
    files,
    notScanned: [...notScanned]
      .map(([extension, count]) => ({ extension, count }))
      .sort((a, b) => (a.extension < b.extension ? -1 : 1)),
  };
  return `${JSON.stringify(envelope, null, 2).replace(UNSAFE_IN_JSON, escapeUnits)}\n`;
}

export function render(run: Run): string {
  return run.options.format === 'json' ? renderJson(run) : renderLines(run);
}
