import type { FileKind, Lang } from '@aburidashi/core';
import { signal } from '@preact/signals';

export interface Sample {
  id: string;
  /** Path relative to /samples/. */
  file: string;
  kind: FileKind;
  title: Record<Lang, string>;
  description: Record<Lang, string>;
  /** A control document without traps. */
  clean: boolean;
  /** File name shown in the results (falls back to the file part of `file`). */
  displayName: string;
}

export type SamplesState =
  | { status: 'idle' | 'loading' | 'error'; samples: readonly Sample[] }
  | { status: 'ready'; samples: readonly Sample[] };

export const samples = signal<SamplesState>({ status: 'idle', samples: [] });

export const SAMPLES_BASE = '/samples/';

const KINDS: ReadonlySet<string> = new Set(['pdf', 'docx', 'html', 'md', 'txt']);
const EXT_KIND: Readonly<Record<string, FileKind>> = {
  pdf: 'pdf',
  docx: 'docx',
  html: 'html',
  htm: 'html',
  md: 'md',
  markdown: 'md',
  txt: 'txt',
};

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v : undefined;
}

function localized(v: unknown, fallback: string): Record<Lang, string> {
  if (typeof v === 'string') return { ja: v, en: v };
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const ja = str(o.ja) ?? str(o.en) ?? fallback;
    return { ja, en: str(o.en) ?? ja };
  }
  return { ja: fallback, en: fallback };
}

function isClean(o: Record<string, unknown>, id: string): boolean {
  if (typeof o.clean === 'boolean') return o.clean;
  const exp = (o.expectations ?? o.expect) as Record<string, unknown> | undefined;
  const must = exp?.mustFind ?? exp?.must_find ?? exp?.find;
  if (Array.isArray(must)) return must.length === 0;
  return /clean/i.test(id);
}

/** Lenient manifest reader: accepts an array or { samples: [...] }, localized or plain strings. */
export function parseManifest(json: unknown): Sample[] {
  const list = Array.isArray(json)
    ? json
    : json && typeof json === 'object' && Array.isArray((json as { samples?: unknown }).samples)
      ? ((json as { samples: unknown[] }).samples as unknown[])
      : [];
  const out: Sample[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const file = str(o.file) ?? str(o.path);
    if (!file) continue;
    const id = str(o.id) ?? file;
    const ext = file.split('.').pop()?.toLowerCase() ?? '';
    const kind = (str(o.kind) && KINDS.has(o.kind as string) ? o.kind : EXT_KIND[ext]) as
      | FileKind
      | undefined;
    if (!kind) continue;
    out.push({
      id,
      file: file.replace(/^\/?samples\//, '').replace(/^\//, ''),
      kind,
      title: localized(o.title, id),
      description: localized(o.description, ''),
      clean: isClean(o, id),
      displayName: str(o.displayName) ?? file.split('/').pop() ?? file,
    });
  }
  return out;
}

export async function loadSamples(): Promise<void> {
  if (samples.value.status === 'loading' || samples.value.status === 'ready') return;
  samples.value = { status: 'loading', samples: [] };
  try {
    const res = await fetch(`${SAMPLES_BASE}manifest.json`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(String(res.status));
    samples.value = { status: 'ready', samples: parseManifest(await res.json()) };
  } catch {
    samples.value = { status: 'error', samples: [] };
  }
}
