// Loaded on first export (see ExportMenu): the report builder pulls in zod, kept out of the entry chunk.
import type { Lang, ScanResult } from '@aburidashi/core';
import { reportToMarkdown, toReportV1 } from '@aburidashi/core/report';

function baseName(name: string): string {
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name).replace(/[\\/:*?"<>|]+/g, '_') || 'report';
}

function save(content: string, type: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadReport(
  result: ScanResult,
  format: 'json' | 'md',
  opts: { redact: boolean; lang: Lang },
): void {
  const report = toReportV1(result, {
    redact: opts.redact,
    generatedAt: new Date().toISOString(),
    lang: opts.lang,
  });
  const base = `${baseName(result.file.name)}.aburidashi`;
  if (format === 'json') {
    save(`${JSON.stringify(report, null, 2)}\n`, 'application/json', `${base}.json`);
  } else {
    save(reportToMarkdown(report, opts.lang), 'text/markdown;charset=utf-8', `${base}.md`);
  }
}
