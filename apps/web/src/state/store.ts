import type { FileKind, Lang, ScanResult } from '@aburidashi/core';
import { computed, effect, signal } from '@preact/signals';
import type { ScanProgress } from '../engine';
import type { NetworkSnapshot } from '../engine/network';

export type XrayMode = 'human' | 'ai' | 'reveal';
export type Zoom = 'fit' | 1 | 1.5;
export type FileStatus = 'queued' | 'scanning' | 'done' | 'error';
export type FileOrigin = 'local' | 'sample' | 'paste';

export interface FileError {
  /** 'too-large' | 'unsupported' | 'encrypted' | 'read' | 'aborted' | 'sample' | engine-specific codes */
  code: string;
  detail?: string;
}

export interface FileEntry {
  id: string;
  name: string;
  size: number;
  origin: FileOrigin;
  status: FileStatus;
  kind?: FileKind | null;
  progress?: ScanProgress;
  result?: ScanResult;
  error?: FileError;
}

/** Which surface asked for the selection: the others scroll to it, the origin does not move. */
export type SelectionOrigin = 'list' | 'viewer' | 'ai' | 'summary';

export interface Selection {
  id: string;
  origin: SelectionOrigin;
  /** Bumped on every select so re-selecting the same finding scrolls again. */
  seq: number;
}

const LANG_KEY = 'aburidashi.lang';

function initialLang(): Lang {
  try {
    const saved = globalThis.localStorage?.getItem(LANG_KEY);
    if (saved === 'ja' || saved === 'en') return saved;
  } catch {
    // storage can be disabled; fall through to the browser language
  }
  const langs = globalThis.navigator?.languages ?? [];
  if (langs.length === 0) return 'ja';
  return langs.some((l) => l.toLowerCase().startsWith('ja')) ? 'ja' : 'en';
}

export const lang = signal<Lang>(initialLang());
export const files = signal<readonly FileEntry[]>([]);
export const activeFileId = signal<string | null>(null);
export const mode = signal<XrayMode>('reveal');
export const zoom = signal<Zoom>('fit');
export const selection = signal<Selection | null>(null);
export const redact = signal(false);
/** Last rejection message from the drop zone (already localized). */
export const dropNotice = signal<string | null>(null);
/** Text announced by the global polite live region. */
export const announcement = signal('');
/** Network monitor snapshot; null when the browser cannot measure. */
export const network = signal<NetworkSnapshot | null>(null);
/** Incremented to restart the reveal sweep. */
export const revealRun = signal(0);

export const activeFile = computed<FileEntry | null>(
  () => files.value.find((f) => f.id === activeFileId.value) ?? null,
);
export const activeResult = computed<ScanResult | null>(() => activeFile.value?.result ?? null);
export const selectedFindingId = computed<string | null>(() => selection.value?.id ?? null);
export const hasFiles = computed(() => files.value.length > 0);
export const busy = computed(() =>
  files.value.some((f) => f.status === 'queued' || f.status === 'scanning'),
);

let selectSeq = 0;
export function selectFinding(id: string | null, origin: SelectionOrigin): void {
  selection.value = id === null ? null : { id, origin, seq: ++selectSeq };
}

export function setLang(next: Lang): void {
  lang.value = next;
  try {
    globalThis.localStorage?.setItem(LANG_KEY, next);
  } catch {
    // ignore: the choice still applies to this session
  }
}

export function setMode(next: XrayMode): void {
  if (next === 'reveal') revealRun.value++;
  mode.value = next;
}

export function updateFile(id: string, patch: Partial<FileEntry>): void {
  files.value = files.value.map((f) => (f.id === id ? { ...f, ...patch } : f));
}

export function announce(text: string): void {
  // Clearing first makes screen readers repeat an identical message.
  announcement.value = '';
  queueMicrotask(() => {
    announcement.value = text;
  });
}

effect(() => {
  if (typeof document !== 'undefined') document.documentElement.lang = lang.value;
});
