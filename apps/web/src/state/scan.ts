import type { ScanResult } from '@aburidashi/core';
import { DEFAULT_SETTINGS, SEVERITIES } from '@aburidashi/core/types';
import { MAX_FILE_BYTES } from '../engine/limits';
import { dict, formatBytes, formatNumber } from '../i18n';
import { navigate, route } from './router';
import { SAMPLES_BASE, type Sample } from './samples';
import { coverageGaps } from './scanLimits';
import {
  activeFileId,
  announce,
  dropNotice,
  type FileEntry,
  type FileError,
  type FileOrigin,
  files,
  lang,
  redact,
  selection,
  updateFile,
} from './store';

type Engine = typeof import('../engine');
let engine: Promise<Engine> | undefined;

/** The engine (parsers, PDF renderer) loads on first use so the landing page stays light. */
export function loadEngine(): Promise<Engine> {
  engine ??= import('../engine').catch((e: unknown) => {
    engine = undefined;
    throw e;
  });
  return engine;
}

interface Job {
  file?: File;
  bytes?: Uint8Array;
  url?: string;
  controller?: AbortController;
}

const jobs = new Map<string, Job>();
let seq = 0;
let pumping = false;

function enqueue(name: string, size: number, origin: FileOrigin, job: Job): FileEntry {
  const entry: FileEntry = { id: `file-${++seq}`, name, size, origin, status: 'queued' };
  jobs.set(entry.id, job);
  return entry;
}

function admit(entries: FileEntry[]): void {
  if (entries.length === 0) return;
  files.value = [...files.value, ...entries];
  const first = entries[0];
  if (first) setActiveFile(first.id);
  if (route.value !== 'home') navigate('/');
  void pump();
}

export function setActiveFile(id: string | null): void {
  if (activeFileId.value === id) return;
  activeFileId.value = id;
  selection.value = null;
}

/** Adds dropped/selected files. Files over 30 MB are rejected with a notice instead of being queued. */
export function addLocalFiles(list: Iterable<File>): void {
  const d = dict.value;
  const accepted: FileEntry[] = [];
  const rejected: string[] = [];
  for (const file of list) {
    if (file.size > MAX_FILE_BYTES) {
      rejected.push(d.drop.tooLarge(file.name, formatBytes(file.size, d.locale)));
      continue;
    }
    accepted.push(enqueue(file.name, file.size, 'local', { file }));
  }
  dropNotice.value = rejected.length ? rejected.join(' ') : null;
  if (rejected.length) announce(rejected.join(' '));
  admit(accepted);
}

export function addPastedText(text: string): void {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length === 0) return;
  if (bytes.length > MAX_FILE_BYTES) {
    const d = dict.value;
    dropNotice.value = d.drop.tooLarge(d.drop.pastedName, formatBytes(bytes.length, d.locale));
    return;
  }
  dropNotice.value = null;
  admit([enqueue(dict.value.drop.pastedName, bytes.length, 'paste', { bytes })]);
}

export function openSample(sample: Sample): void {
  const existing = files.value.find((f) => f.origin === 'sample' && f.name === fileName(sample));
  if (existing && existing.status !== 'error') {
    setActiveFile(existing.id);
    if (route.value !== 'home') navigate('/');
    return;
  }
  dropNotice.value = null;
  admit([enqueue(fileName(sample), 0, 'sample', { url: SAMPLES_BASE + sample.file })]);
}

function fileName(sample: Sample): string {
  return sample.displayName;
}

export function cancelFile(id: string): void {
  jobs.get(id)?.controller?.abort();
  removeFile(id);
}

export function retryFile(id: string): void {
  if (!jobs.has(id)) return;
  updateFile(id, { status: 'queued', error: undefined, progress: undefined });
  void pump();
}

export function removeFile(id: string): void {
  const list = files.value;
  const index = list.findIndex((f) => f.id === id);
  if (index < 0) return;
  const entry = list[index];
  jobs.get(id)?.controller?.abort();
  jobs.delete(id);
  if (entry?.result) releaseResult(entry.result);
  const rest = list.filter((f) => f.id !== id);
  files.value = rest;
  if (activeFileId.value === id) {
    const next = rest[Math.min(index, rest.length - 1)];
    setActiveFile(next ? next.id : null);
  }
}

export function clearAll(): void {
  for (const job of jobs.values()) job.controller?.abort();
  jobs.clear();
  for (const f of files.value) if (f.result) releaseResult(f.result);
  files.value = [];
  setActiveFile(null);
  dropNotice.value = null;
}

/** Revokes blob: URLs held by PDF page images. */
function releaseResult(result: ScanResult): void {
  if (result.view.kind !== 'pages') return;
  for (const p of result.view.pages) {
    for (const url of [p.humanImage, p.textlessImage]) {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
    }
  }
}

async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const next = files.value.find((f) => f.status === 'queued');
      if (!next) break;
      await run(next);
    }
  } finally {
    pumping = false;
  }
}

async function readBytes(entry: FileEntry, job: Job, signal: AbortSignal): Promise<Uint8Array> {
  if (job.bytes) return job.bytes;
  if (job.file) return new Uint8Array(await job.file.arrayBuffer());
  if (job.url) {
    let res: Response;
    try {
      res = await fetch(job.url, { signal, credentials: 'same-origin' });
    } catch (e) {
      if (signal.aborted) throw e;
      throw new FetchError();
    }
    if (!res.ok) throw new FetchError();
    const bytes = new Uint8Array(await res.arrayBuffer());
    job.bytes = bytes;
    updateFile(entry.id, { size: bytes.length });
    return bytes;
  }
  throw new Error('no input');
}

class FetchError extends Error {}

async function run(entry: FileEntry): Promise<void> {
  const job = jobs.get(entry.id);
  if (!job) return;
  const controller = new AbortController();
  job.controller = controller;
  updateFile(entry.id, { status: 'scanning', progress: { stage: 'read' }, error: undefined });
  const alive = () => files.value.some((f) => f.id === entry.id);
  try {
    const bytes = await readBytes(entry, job, controller.signal);
    if (bytes.length === 0) {
      updateFile(entry.id, { status: 'error', error: { code: 'empty' } });
      return;
    }
    const { detectKind, scanFile } = await loadEngine();
    const kind = detectKind(entry.name, bytes);
    if (!kind) {
      jobs.delete(entry.id);
      updateFile(entry.id, { status: 'error', kind: null, error: { code: 'unsupported' } });
      return;
    }
    updateFile(entry.id, { kind });
    const result = await scanFile(
      { name: entry.name, bytes },
      {
        settings: { ...DEFAULT_SETTINGS, lang: lang.value, redactSnippets: redact.value },
        signal: controller.signal,
        onProgress: (progress) => {
          if (alive()) updateFile(entry.id, { progress });
        },
      },
    );
    if (!alive()) {
      releaseResult(result);
      return;
    }
    jobs.delete(entry.id);
    updateFile(entry.id, { status: 'done', result, progress: { stage: 'done' } });
    if (activeFileId.value === entry.id) announceResult(entry.name, result);
  } catch (e) {
    if (!alive()) return;
    updateFile(entry.id, { status: 'error', error: toFileError(e, controller.signal) });
  } finally {
    if (job.controller === controller) job.controller = undefined;
  }
}

function toFileError(e: unknown, signal: AbortSignal): FileError {
  if (signal.aborted || (e instanceof DOMException && e.name === 'AbortError'))
    return { code: 'aborted' };
  if (e instanceof FetchError) return { code: 'sample' };
  if (e instanceof Error && e.name === 'ScanError') {
    const code = (e as { code?: unknown }).code;
    return { code: typeof code === 'string' ? code : 'scan', detail: e.message };
  }
  return { code: 'generic', detail: e instanceof Error ? e.message : String(e) };
}

export function announceResult(name: string, result: ScanResult): void {
  const d = dict.value;
  const parts = SEVERITIES.filter((s) => result.summary.counts[s] > 0).map((s) =>
    d.summary.countItem(d.severity[s], result.summary.counts[s]),
  );
  announce(
    d.summary.announce(
      name,
      parts.length
        ? d.summary.countsPhrase(parts)
        : coverageGaps(result.coverage).length > 0
          ? d.summary.partialPhrase
          : d.summary.noFindingsPhrase,
      formatNumber(result.summary.aiOnlyChars, d.locale),
    ),
  );
}
