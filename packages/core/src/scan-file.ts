import { sha256Hex } from './hash';
import { MAX_FILE_BYTES } from './limits';
import { finalizeScan } from './scan';
import type { FileKind, PartialScan, ScanResult, Settings } from './types';

export interface ScanProgress {
  stage: 'read' | 'hash' | 'parse' | 'render' | 'analyze' | 'done';
  page?: number;
  pages?: number;
}

export interface ScanOptions {
  settings: Settings;
  signal?: AbortSignal;
  onProgress?: (p: ScanProgress) => void;
}

export interface ScanInput {
  name: string;
  bytes: Uint8Array;
}

export interface EngineOptions {
  settings: Settings;
  signal?: AbortSignal;
  onProgress?: (p: ScanProgress) => void;
}

/** The format scanners a host provides: the browser and Node load and render differently. */
export interface Engines {
  pdf(bytes: Uint8Array, o: EngineOptions): Promise<PartialScan>;
  docx(bytes: Uint8Array): Promise<PartialScan>;
  text(text: string, syntax: 'markdown' | 'plain'): PartialScan;
  /** Absent when the host cannot compute styles: HTML then fails with ScanError 'unsupported'. */
  html?(html: string, o: EngineOptions): Promise<PartialScan>;
}

export type ScanErrorCode = 'too-large' | 'unsupported' | 'parse-failed' | 'aborted';

/** The only error scanFile() rejects with; the UI localizes by code, the message is for developers. */
export class ScanError extends Error {
  override readonly name = 'ScanError';
  readonly code: ScanErrorCode;

  constructor(code: ScanErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04
const DOCX_MAIN_PART = 'word/document.xml';

const KIND_BY_EXTENSION: Readonly<Record<string, FileKind>> = {
  pdf: 'pdf',
  docx: 'docx',
  docm: 'docx',
  dotx: 'docx',
  dotm: 'docx',
  html: 'html',
  htm: 'html',
  xhtml: 'html',
  md: 'md',
  markdown: 'md',
  mdc: 'md',
  mdx: 'md',
  mdown: 'md',
  mkd: 'md',
  txt: 'txt',
  text: 'txt',
  json: 'txt',
  jsonc: 'txt',
  json5: 'txt',
  yaml: 'txt',
  yml: 'txt',
  toml: 'txt',
  csv: 'txt',
  tsv: 'txt',
};

/** Agent rule files without an extension (Cursor, Windsurf, Cline, Roo, Goose). */
const KIND_BY_NAME: Readonly<Record<string, FileKind>> = {
  '.cursorrules': 'txt',
  '.windsurfrules': 'txt',
  '.clinerules': 'txt',
  '.roorules': 'txt',
  '.goosehints': 'txt',
};

function startsWithBytes(bytes: Uint8Array, magic: readonly number[]): boolean {
  return bytes.length >= magic.length && magic.every((b, i) => bytes[i] === b);
}

function kindFromName(name: string): FileKind | null {
  const base = (name.split(/[\\/]/).pop() ?? '').toLowerCase();
  const byName = KIND_BY_NAME[base];
  if (byName) return byName;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? (KIND_BY_EXTENSION[base.slice(dot + 1)] ?? null) : null;
}

/**
 * Whether a ZIP's central directory lists the entry. Entry names are never compressed, so this needs no
 * inflating. Returns null when the archive cannot be read this way (truncated, ZIP64, corrupt).
 */
function zipHasEntry(bytes: Uint8Array, entry: string): boolean | null {
  const EOCD_SIGNATURE = 0x06054b50;
  const CEN_SIGNATURE = 0x02014b50;
  const EOCD_SIZE = 22;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lowest = Math.max(0, bytes.length - EOCD_SIZE - 0xffff);
  let eocd = -1;
  for (let i = bytes.length - EOCD_SIZE; i >= lowest; i--) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  if (count === 0xffff || p === 0xffffffff) return null;
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== CEN_SIGNATURE) return null;
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength)).replaceAll('\\', '/');
    if (name === entry) return true;
    p += 46 + nameLength + extraLength + commentLength;
  }
  return false;
}

/** Detects the kind by magic bytes first (%PDF-, PK zip with word/document.xml), then by extension. */
export function detectKind(name: string, bytes: Uint8Array): FileKind | null {
  if (startsWithBytes(bytes, PDF_MAGIC)) return 'pdf';
  const byName = kindFromName(name);
  if (startsWithBytes(bytes, ZIP_MAGIC)) {
    const isDocx = zipHasEntry(bytes, DOCX_MAIN_PART);
    // An unreadable archive named .docx still goes to the DOCX engine so the user sees "could not parse".
    return (isDocx ?? byName === 'docx') ? 'docx' : null;
  }
  return byName;
}

interface DecodedText {
  text: string;
  /** What the decoder had to do, recorded in the unicode coverage entry. */
  notes: string[];
}

const BOMS = [
  { bytes: [0xef, 0xbb, 0xbf], encoding: 'utf-8' },
  { bytes: [0xff, 0xfe], encoding: 'utf-16le' },
  { bytes: [0xfe, 0xff], encoding: 'utf-16be' },
] as const;

/** Encoding named by <meta charset> / http-equiv in the first 1024 bytes (the HTML prescan window). */
function declaredHtmlEncoding(bytes: Uint8Array): string | null {
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 1024));
  const label = /<meta\b[^>]*?charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head)?.[1];
  if (!label) return null;
  try {
    const { encoding } = new TextDecoder(label);
    // HTML treats a declared UTF-16 as UTF-8: the bytes were already ASCII-compatible to be read here.
    return encoding.startsWith('utf-16') ? 'utf-8' : encoding;
  } catch {
    return null;
  }
}

/**
 * Decodes text the way the document's consumers would: BOM first, then strict UTF-8, then (HTML only) the
 * declared charset, finally lossy UTF-8. A BOM is stripped so offsets match what a viewer shows.
 */
function decodeText(bytes: Uint8Array, kind: 'html' | 'md' | 'txt'): DecodedText {
  const bom = BOMS.find((b) => startsWithBytes(bytes, b.bytes));
  if (bom) {
    return {
      text: new TextDecoder(bom.encoding).decode(bytes),
      notes: [`${bom.encoding} BOM removed`],
    };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), notes: [] };
  } catch {
    const declared = kind === 'html' ? declaredHtmlEncoding(bytes) : null;
    if (declared && declared !== 'utf-8') {
      return {
        text: new TextDecoder(declared).decode(bytes),
        notes: [`decoded as ${declared}`],
      };
    }
    return {
      text: new TextDecoder('utf-8').decode(bytes),
      notes: ['invalid UTF-8 replaced with U+FFFD'],
    };
  }
}

function withDecodeNotes(partial: PartialScan, notes: readonly string[]): PartialScan {
  if (notes.length === 0) return partial;
  const note = notes.join('; ');
  return {
    ...partial,
    coverage: partial.coverage.map((c) =>
      c.check === 'unicode' ? { ...c, detail: c.detail ? `${c.detail}; ${note}` : note } : c,
    ),
  };
}

/** Progress as reported by the PDF engine; its own stage names map onto ScanProgress. */
interface EngineProgress {
  stage?: string;
  page?: number;
  pages?: number;
}

const STAGES: ReadonlySet<string> = new Set<ScanProgress['stage']>([
  'read',
  'hash',
  'parse',
  'render',
  'analyze',
  'done',
]);

function toScanProgress(p: EngineProgress): ScanProgress {
  const stage =
    p.stage !== undefined && STAGES.has(p.stage) ? (p.stage as ScanProgress['stage']) : 'render';
  return {
    stage,
    ...(p.page === undefined ? {} : { page: p.page }),
    ...(p.pages === undefined ? {} : { pages: p.pages }),
  };
}

/** Lets the UI paint the latest progress before a long synchronous analysis. */
function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new ScanError('aborted', 'Scan aborted');
}

function toScanError(err: unknown, signal: AbortSignal | undefined, name: string): ScanError {
  if (err instanceof ScanError) return err;
  const errName = typeof err === 'object' && err !== null && 'name' in err ? String(err.name) : '';
  if (signal?.aborted || errName === 'AbortError') {
    return new ScanError('aborted', 'Scan aborted', { cause: err });
  }
  if (errName === 'PasswordException') {
    return new ScanError('unsupported', `${name}: password-protected PDFs are not supported`, {
      cause: err,
    });
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new ScanError('parse-failed', `${name}: could not be parsed (${detail})`, { cause: err });
}

async function runEngine(
  engines: Engines,
  kind: FileKind,
  { name, bytes }: ScanInput,
  opts: ScanOptions,
  report: (p: ScanProgress) => void,
): Promise<PartialScan> {
  const { settings, signal } = opts;
  switch (kind) {
    case 'pdf':
      return engines.pdf(bytes, {
        settings,
        signal,
        onProgress: (p: EngineProgress) => report(toScanProgress(p)),
      });
    case 'docx':
      report({ stage: 'analyze' });
      await yieldToUi();
      return engines.docx(bytes);
    case 'html': {
      if (!engines.html) {
        throw new ScanError('unsupported', `${name}: HTML needs a browser to be scanned`);
      }
      const decoded = decodeText(bytes, kind);
      report({ stage: 'render' });
      return withDecodeNotes(await engines.html(decoded.text, { settings, signal }), decoded.notes);
    }
    case 'md':
    case 'txt': {
      const decoded = decodeText(bytes, kind);
      report({ stage: 'analyze' });
      await yieldToUi();
      const partial = engines.text(decoded.text, kind === 'md' ? 'markdown' : 'plain');
      return withDecodeNotes(partial, decoded.notes);
    }
  }
}

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function scanWith(
  engines: Engines,
  input: ScanInput,
  opts: ScanOptions,
): Promise<ScanResult> {
  const { name, bytes } = input;
  const { signal } = opts;
  const report = (p: ScanProgress) => opts.onProgress?.(p);
  const started = performance.now();
  throwIfAborted(signal);
  report({ stage: 'read' });
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new ScanError(
      'too-large',
      `${name}: ${megabytes(bytes.byteLength)} exceeds the ${megabytes(MAX_FILE_BYTES)} limit`,
    );
  }
  const kind = detectKind(name, bytes);
  if (!kind) throw new ScanError('unsupported', `${name}: unsupported file type`);
  report({ stage: 'hash' });
  const sha256 = await sha256Hex(bytes);
  throwIfAborted(signal);
  report({ stage: 'parse' });
  let partial: PartialScan;
  try {
    partial = await runEngine(engines, kind, input, opts, report);
  } catch (err) {
    throw toScanError(err, signal, name);
  }
  throwIfAborted(signal);
  const result = finalizeScan(
    partial,
    { name, size: bytes.byteLength, kind, sha256 },
    performance.now() - started,
  );
  report({ stage: 'done' });
  return result;
}

/**
 * The whole path of one file, the same in every host: size limit, kind, hash, engine, finalizeScan. */
export function createScanFile(
  engines: Engines,
): (input: ScanInput, opts: ScanOptions) => Promise<ScanResult> {
  return (input, opts) => scanWith(engines, input, opts);
}
