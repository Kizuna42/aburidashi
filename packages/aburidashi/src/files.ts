import type { Dirent, Stats } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join, normalize, relative, resolve, sep } from 'node:path';
import { MAX_FILE_BYTES } from '@aburidashi/core/limits';
import { detectKind } from '@aburidashi/core/scan-file';
import { UsageError } from './args';
import { ScanError, tooLarge } from './scan';

/** A file to scan. */
export interface Target {
  /** How the output names it: relative to the working directory unless it was given as an absolute path. */
  path: string;
  /** Absolute. */
  file: string;
}

/** Files that are not scanned because of their format: extension → how many. */
export type NotScanned = Map<string, number>;

export interface Selection {
  targets: Target[];
  notScanned: NotScanned;
}

/** The same spelling on every platform, and the one GitHub expects. */
export function displayPath(path: string): string {
  return sep === '/' ? path : path.replaceAll(sep, '/');
}

const NO_BYTES = new Uint8Array();

/** Whether the CLI scans a file with this name. HTML needs a browser. */
export function isScannable(name: string): boolean {
  const kind = detectKind(name, NO_BYTES);
  return kind !== null && kind !== 'html';
}

export function countNotScanned(counts: NotScanned, name: string): void {
  const extension = extname(basename(name)).toLowerCase();
  counts.set(extension, (counts.get(extension) ?? 0) + 1);
}

/** Tests absolute paths against the --exclude prefixes. A prefix ends at a path separator: "doc" is not "docs". */
export function excluder(prefixes: readonly string[]): (file: string) => boolean {
  const roots = prefixes.map((p) => resolve(p));
  return (file) =>
    roots.some((root) => {
      const rest = relative(root, file);
      return (
        rest === '' || !(rest === '..' || rest.startsWith(`..${sep}`) || rest === resolve(rest))
      );
    });
}

const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['.git', 'node_modules']);

/**
 * The files under the paths, each once. A named file is always selected; in a directory the name decides, in
 * sorted order, without .git, node_modules and symbolic links.
 */
export async function selectFiles(paths: string[], exclude: readonly string[]): Promise<Selection> {
  const excluded = excluder(exclude);
  const targets = new Map<string, Target>();
  const notScanned: NotScanned = new Map();
  const seen = new Set<string>();

  const walk = async (path: string): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch (error) {
      throw new UsageError(`cannot read the directory "${path}": ${(error as Error).message}`);
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const child = join(path, entry.name);
      const file = resolve(child);
      if (excluded(file)) continue;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) await walk(child);
      } else if (entry.isFile() && !seen.has(file)) {
        seen.add(file);
        if (isScannable(entry.name)) targets.set(file, { path: displayPath(child), file });
        else countNotScanned(notScanned, entry.name);
      }
    }
  };

  // Named files first: one of them may also be inside a named directory, where only its name would count.
  const directories: string[] = [];
  for (const path of paths) {
    let info: Stats;
    try {
      info = await stat(path);
    } catch {
      throw new UsageError(`no such file or directory: "${path}"`);
    }
    const file = resolve(path);
    if (excluded(file)) continue;
    if (info.isDirectory()) directories.push(normalize(path));
    else if (info.isFile()) {
      seen.add(file);
      targets.set(file, { path: displayPath(normalize(path)), file });
    } else throw new UsageError(`not a file or directory: "${path}"`);
  }
  for (const directory of directories) await walk(directory);
  return { targets: [...targets.values()], notScanned };
}

/** Every pointer file starts like this and is shorter than 1,024 bytes (Git LFS specification). */
const LFS_POINTER = 'version https://git-lfs.github.com/spec/';

/** Refuses the small text file that stands for a file kept in Git LFS: scanning it says nothing about the file. */
export function refuseLfsPointer(bytes: Uint8Array): void {
  if (bytes.length >= 1024) return;
  if (new TextDecoder('latin1').decode(bytes.subarray(0, LFS_POINTER.length)) === LFS_POINTER) {
    throw new ScanError('parse-failed', 'Git LFS pointer');
  }
}

export async function readTarget({ path, file }: Target): Promise<Uint8Array> {
  const { size } = await stat(file);
  if (size > MAX_FILE_BYTES) throw tooLarge(path, size);
  const bytes = await readFile(file);
  refuseLfsPointer(bytes);
  return bytes;
}
