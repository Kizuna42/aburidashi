import JSZip from 'jszip';
import { attr, childrenNamed, type Document, decodeXml, parseXml } from './xml';

export interface Relationship {
  /** Last segment of the relationship type URI, e.g. 'header', 'core-properties'. */
  type: string;
  /** Package path of the target part (no leading slash). */
  target: string;
}

/** Guard against zip bombs: no single XML part of a ≤ 30 MB upload needs more than this. */
const MAX_PART_BYTES = 128 * 1024 * 1024;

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
  private constructor(private readonly parts: ReadonlyMap<string, JSZip.JSZipObject>) {}

  static async open(bytes: Uint8Array): Promise<DocxPackage> {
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
    zip.forEach((path, entry) => {
      if (!entry.dir) parts.set(normalizePath(path).toLowerCase(), entry);
    });
    return new DocxPackage(parts);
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
    const declared = (entry as unknown as { _data?: { uncompressedSize?: number } })._data
      ?.uncompressedSize;
    if (typeof declared === 'number' && declared > MAX_PART_BYTES) {
      throw new Error(`${path} is too large to scan (${declared} bytes uncompressed)`);
    }
    let bytes: Uint8Array;
    try {
      bytes = await entry.async('uint8array');
    } catch (e) {
      throw new Error(`${path} could not be decompressed (${message(e)})`);
    }
    return parseXml(decodeXml(bytes), path);
  }

  /** Relationships of a part ('' = the package itself). Missing .rels → []. */
  async rels(source: string): Promise<Relationship[]> {
    const relsPath = source
      ? `${dirOf(source)}_rels/${source.slice(dirOf(source).length)}.rels`
      : '_rels/.rels';
    const doc = await this.xml(relsPath);
    const root = doc?.documentElement;
    if (!root) return [];
    const out: Relationship[] = [];
    for (const rel of childrenNamed(root, 'rel', 'Relationship')) {
      if (attr(rel, null, 'TargetMode')?.toLowerCase() === 'external') continue;
      const type = attr(rel, null, 'Type')?.split('/').pop();
      const target = attr(rel, null, 'Target');
      if (!type || !target) continue;
      const path = target.startsWith('/')
        ? normalizePath(target)
        : normalizePath(dirOf(source) + target);
      out.push({ type, target: path });
    }
    return out;
  }
}
