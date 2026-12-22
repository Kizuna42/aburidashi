#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { ENGINE_VERSION } from '@aburidashi/core';
import { type ReportV1, redactReport } from '@aburidashi/core/report';
import type { Report } from '../index';
import { HELP, type Options, parseOptions, UsageError } from './args';
import { readTarget, refuseLfsPointer, selectFiles, type Target } from './files';
import { render, safe } from './output';
import { ScanError, scan, stopWorker } from './scan';
import { type ChangedFile, type Changes, changedFiles, introducedIds, readBase } from './since';
import { decide, type FileResult } from './verdict';

/** Why a file has no report. The path is not repeated: every line names it already. */
function describeError(error: unknown, path: string): { code: string; message: string } {
  const { message } = error as Error;
  const text = message.startsWith(`${path}: `) ? message.slice(path.length + 2) : message;
  return error instanceof ScanError
    ? { code: error.code, message: text }
    : { code: 'unreadable', message: text };
}

async function scanTarget(target: Target, timeoutMs: number): Promise<Report> {
  return scan({ name: target.path, bytes: await readTarget(target) }, { timeoutMs });
}

/** The findings of a changed file that its earlier version does not have. */
async function introducedBy(
  target: ChangedFile,
  report: Report,
  base: string,
  { timeoutMs }: Options,
  notes: string[],
): Promise<string[]> {
  if (report.findings.length === 0) return [];
  if (target.basePath === undefined) return introducedIds(report.findings, []);
  try {
    const bytes = await readBase(base, target.basePath);
    refuseLfsPointer(bytes);
    const before = await scan({ name: target.basePath, bytes }, { timeoutMs });
    return introducedIds(report.findings, before.findings);
  } catch (error) {
    const { code } = describeError(error, target.basePath);
    notes.push(
      `the earlier version of ${target.path} could not be scanned (${code}), so all its findings count as added`,
    );
    return introducedIds(report.findings, []);
  }
}

/** The parts of an error message that may quote the document. */
function redactError(error: { code: string; message: string }): { code: string; message: string } {
  return { ...error, message: error.message.replace(/^(could not be parsed) \(.*\)$/s, '$1') };
}

async function main(argv: string[]): Promise<number> {
  const options = parseOptions(argv);
  if (options === 'help' || options === 'version') {
    process.stdout.write(options === 'help' ? HELP : `${ENGINE_VERSION}\n`);
    return 0;
  }
  const { paths, exclude, since, timeoutMs, redact } = options;
  const changes: Changes | undefined =
    since === undefined ? undefined : await changedFiles(since, paths, exclude);
  const { targets, notScanned } = changes ?? (await selectFiles(paths, exclude));
  if (!changes && targets.length === 0) {
    throw new UsageError('no supported file found (PDF, DOCX, Markdown, text)');
  }

  const files: FileResult[] = [];
  const notes: string[] = [];
  for (const target of targets) {
    const { path } = target;
    try {
      const report = await scanTarget(target, timeoutMs);
      const introduced =
        changes && (await introducedBy(target, report, changes.base, options, notes));
      files.push({
        path,
        status: 'scanned',
        report: redact ? (redactReport(report as ReportV1) as Report) : report,
        ...(introduced ? { introduced } : {}),
      });
    } catch (error) {
      const described = describeError(error, path);
      files.push({
        path,
        status: 'failed',
        error: redact ? redactError(described) : described,
      });
    }
  }

  const verdict = decide(files, options);
  const run = { version: ENGINE_VERSION, options, files, notScanned, notes, verdict };
  // The JSON envelope has no place for notes.
  if (options.format === 'json') {
    for (const note of notes) process.stderr.write(`aburidashi: ${safe(note)}\n`);
  }
  const text = render(run);
  if (options.output === undefined) process.stdout.write(text);
  else await writeFile(options.output, text);
  return verdict.exitCode;
}

/** Node exits with 1 after an uncaught error, which would read as "findings". */
function crash(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`aburidashi: ${safe(message)}\n`);
  process.exit(2);
}

process.on('uncaughtException', crash);
// A signal ends a process without its 'exit' event.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.once(signal, () => {
    stopWorker();
    process.kill(process.pid, signal);
  });
}
try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  crash(error);
}
