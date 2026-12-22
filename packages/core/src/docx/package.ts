import JSZip from 'jszip';
import { attr, childrenNamed, type Document, decodeXml, parseXml } from './xml';

export interface Relationship {
  /** Last segment of the relationship type URI, e.g. 'header', 'core-properties'. */
  type: string;
  /** Package path of the target part (no leading slash); for an external target, the URI as written. */
  target: string;
  /** The target is a file outside the package (TargetMode="External"). */
  external?: boolean;
}

/**
 * Zip-bomb guards. Deflate expands about 1000:1, so the 30 MB upload cap says nothing about the inflated size,
 * and each part is inflated, decoded to a string and parsed into a DOM (several times its size in memory).
 * Real documents stay far below these: a 300-page report's document.xml is 5–10 MB.
 */
export interface DocxLimits {
  /** Largest inflated size of one part. */
  maxPartBytes: number;
  /** Inflated bytes all parts read from one package may add up to. */
  maxTotalBytes: number;
  /** Entries (files) in the ZIP. */
  maxEntries: number;
}

export const DOCX_LIMITS: DocxLimits = {
  maxPartBytes: 24 * 1024 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
  maxEntries: 10_000,
};

/** The package is too large to scan safely (zip bomb or an extreme document). Never swallowed per part. */
export class DocxLimitError extends Error {
  constructor(detail: string) {
    super(`This DOCX is too large to scan safely (${detail}).`);
    this.name = 'DocxLimitError';
  }
}

interface InternalStream {
  on(event: 'data', cb: (chunk: Uint8Array) => void): InternalStream;
  on(event: 'error', cb: (e: unknown) => void): InternalStream;
  on(event: 'end', cb: () => void): InternalStream;
  resume(): InternalStream;
  pause(): InternalStream;
}

const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function normalizePath(path: string): string {
  const out: string[] = [];
  for (const seg of path.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i + 1);
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** An OPC package (ZIP) with case-insensitive part lookup. */
export class DocxPackage {
  /** Inflated bytes read so far (all parts). */
  private inflated = 0;

  private constructor(
    private readonly parts: ReadonlyMap<string, JSZip.JSZipObject>,
    private readonly limits: DocxLimits,
  ) {}

  static async open(bytes: Uint8Array, limits: DocxLimits = DOCX_LIMITS): Promise<DocxPackage> {
    if (OLE_SIGNATURE.every((b, i) => bytes[i] === b)) {
      throw new Error(
        'This file is an OLE compound document (a password-protected DOCX or a legacy .doc); only unencrypted .docx files can be scanned.',
      );
    }
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch (e) {
      throw new Error(
        `Not a valid DOCX file: the ZIP container could not be read (${message(e)}).`,
      );
    }
    const parts = new Map<string, JSZip.JSZipObject>();
    let entries = 0;
    zip.forEach((path, entry) => {
      entries++;
      if (!entry.dir) parts.set(normalizePath(path).toLowerCase(), entry);
    });
    if (entries > limits.maxEntries) {
      throw new DocxLimitError(`${entries} entries in the ZIP; the limit is ${limits.maxEntries}`);
    }
    return new DocxPackage(parts, limits);
  }

  has(path: string): boolean {
    return this.parts.has(normalizePath(path).toLowerCase());
  }

  /** All part paths (lower-cased). */
  paths(): string[] {
    return [...this.parts.keys()];
  }

  /** Parsed XML part, or null when the part does not exist. Throws on unreadable or malformed parts. */
  async xml(path: string): Promise<Document | null> {
    const entry = this.parts.get(normalizePath(path).toLowerCase());
    if (!entry) return null;
    const bytes = await this.inflate(path, entry);
    return parseXml(decodeXml(bytes), path);
  }

  /**
   * Inflates one part within the per-part limit and the package budget. The declared size in the ZIP header
   * is only a fast pre-check (it can lie); the stream is stopped as soon as the real output passes the limit.
   */
  private async inflate(path: string, entry: JSZip.JSZipObject): Promise<Uint8Array> {
    const { maxPartBytes, maxTotalBytes } = this.limits;
    const budget = maxTotalBytes - this.inflated;
    const limit = Math.min(maxPartBytes, budget);
    const tooLarge = (size: number): DocxLimitError =>
      size > maxPartBytes
        ? new DocxLimitError(`${path} inflates to more than ${maxPartBytes} bytes`)
        : new DocxLimitError(`its parts inflate to more than ${maxTotalBytes} bytes in total`);
    const declared = (entry as unknown as { _data?: { uncompressedSize?: number } })._data
      ?.uncompressedSize;
    if (typeof declared === 'number' && declared > limit) throw tooLarge(declared);

    const stream = (
      entry as unknown as { internalStream(type: 'uint8array'): InternalStream }
    ).internalStream('uint8array');
    const chunks: Uint8Array[] = [];
    let size = 0;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (e: unknown): void => {
        if (settled) return;
        settled = true;
        stream.pause();
        chunks.length = 0;
        reject(e);
      };
      stream
        .on('data', (chunk) => {
          if (settled) return;
          size += chunk.length;
          if (size > limit) fail(tooLarge(size));
          else chunks.push(chunk);
        })
        .on('error', (e) => fail(new Error(`${path} could not be decompressed (${message(e)})`)))
        .on('end', () => {
          if (settled) return;
          settled = true;
          resolve();
        })
        .resume();
    });
    this.inflated += size;
    if (chunks.length === 1 && chunks[0]) return chunks[0];
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }

  /** Relationships of a part ('' = the package itself), external ones included. Missing .rels → []. */
  async rels(source: string): Promise<Relationship[]> {
    const relsPath = source
      ? `${dirOf(source)}_rels/${source.slice(dirOf(source).length)}.rels`
      : '_rels/.rels';
    const doc = await this.xml(relsPath);
    const root = doc?.documentElement;
    if (!root) return [];
    const out: Relationship[] = [];
    for (const rel of childrenNamed(root, 'rel', 'Relationship')) {
      const type = attr(rel, null, 'Type')?.split('/').pop();
      const target = attr(rel, null, 'Target');
      if (!type || !target) continue;
      if (attr(rel, null, 'TargetMode')?.toLowerCase() === 'external') {
        out.push({ type, target, external: true });
        continue;
      }
      const path = target.startsWith('/')
        ? normalizePath(target)
        : normalizePath(dirOf(source) + target);
      out.push({ type, target: path });
    }
    return out;
  }
}
