import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { MAX_FILE_BYTES } from '@aburidashi/core/limits';
import type { Finding } from '../index';
import { UsageError } from './args';
import {
  countNotScanned,
  displayPath,
  excluder,
  isScannable,
  type NotScanned,
  type Selection,
  type Target,
} from './files';
import { SEVERITY_RANK } from './verdict';

const execFileAsync = promisify(execFile);

/** Runs git with an argument list, never through a shell. Rejects when git fails. */
async function git(...args: string[]): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    'git',
    ['--no-optional-locks', '--literal-pathspecs', ...args],
    {
      encoding: 'buffer',
      maxBuffer: 2 * MAX_FILE_BYTES,
      windowsHide: true,
    },
  );
  return stdout;
}

/** What git said, or why it did not run. */
function gitError(error: unknown): string {
  const { stderr, message } = error as Error & { stderr?: Buffer };
  return stderr?.toString().trim() || message;
}

export interface ChangedFile extends Target {
  /** Path in the base commit, from the root of the repository. Absent when there is no earlier version. */
  basePath?: string;
}

export interface Changes extends Selection {
  targets: ChangedFile[];
  /** Object id of the base commit. */
  base: string;
}

/** Parses `git diff --name-status -z`: a status, then one path, or two for a rename or copy. */
export function parseNameStatus(output: string): { path: string; basePath?: string }[] {
  const fields = output.split('\0');
  const out: { path: string; basePath?: string }[] = [];
  for (let i = 0; i + 1 < fields.length; ) {
    const status = fields[i++]?.[0];
    const first = fields[i++] ?? '';
    if (status === 'R') out.push({ path: fields[i++] ?? '', basePath: first });
    else if (status === 'C') out.push({ path: fields[i++] ?? '' });
    else if (status === 'M') out.push({ path: first, basePath: first });
    // A: new. T: it was a symbolic link or a submodule, which is not scanned.
    else out.push({ path: first });
  }
  return out;
}

async function exists(path: string, base: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    // A pull request may have deleted it.
    return (await git('ls-tree', '--name-only', base, '--', path)).length > 0;
  }
}

/** The files that differ between a commit and the working tree. Untracked files are not among them. */
export async function changedFiles(
  ref: string,
  paths: string[],
  exclude: readonly string[],
): Promise<Changes> {
  let root: string;
  try {
    // Relative to the working directory, so symbolic links above the repository do not matter.
    root = resolve((await git('rev-parse', '--show-cdup')).toString().replace(/\r?\n$/, ''));
  } catch (error) {
    throw new UsageError(`--since needs a git repository: ${gitError(error)}`);
  }
  let base: string;
  try {
    base = (await git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`))
      .toString()
      .trim();
  } catch {
    throw new UsageError(
      `--since: "${ref}" is not a commit in this repository. In a shallow clone, fetch it first (in GitHub Actions: fetch-depth: 2 for HEAD^1).`,
    );
  }
  let diff: string;
  try {
    for (const path of paths) {
      if (!(await exists(path, base))) throw new UsageError(`no such file or directory: "${path}"`);
    }
    const flags = ['--name-status', '-z', '-M', '--no-ext-diff', '--no-relative'];
    diff = (await git('diff', ...flags, '--diff-filter=ACMRT', base, '--', ...paths)).toString();
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(`git diff failed: ${gitError(error)}`);
  }
  const excluded = excluder(exclude);
  const targets: ChangedFile[] = [];
  const notScanned: NotScanned = new Map();
  for (const { path, basePath } of parseNameStatus(diff)) {
    const file = resolve(root, path);
    if (excluded(file) || !(await isRegularOrUnreadable(file))) continue;
    if (!isScannable(path)) {
      countNotScanned(notScanned, path);
      continue;
    }
    const target: ChangedFile = { path: displayPath(relative('.', file)), file };
    if (basePath !== undefined) target.basePath = basePath;
    targets.push(target);
  }
  return { targets, notScanned, base };
}

/** Links and submodules are not scanned. A file that cannot be examined stays, so that reading it fails visibly. */
async function isRegularOrUnreadable(file: string): Promise<boolean> {
  try {
    return (await lstat(file)).isFile();
  } catch {
    return true;
  }
}

/** The earlier version of a file. */
export async function readBase(base: string, basePath: string): Promise<Uint8Array> {
  try {
    return await git('cat-file', 'blob', `${base}:${basePath}`);
  } catch (error) {
    throw new Error(`git cat-file failed: ${gitError(error)}`);
  }
}

type Comparable = Pick<Finding, 'id' | 'technique' | 'severity' | 'text' | 'decoded'>;

function keyOf(f: Comparable): string {
  return `${f.technique}\0${(f.decoded ?? f.text).replace(/\s+/g, ' ')}`;
}

/**
 * Ids of the findings that the base does not have. Position plays no part, so moved text is not new. Findings are
 * matched one to one: a second copy of a text is new, and so is one that is now more severe.
 */
export function introducedIds(now: readonly Comparable[], before: readonly Comparable[]): string[] {
  /** Per text, how many findings of each severity rank are not matched yet. */
  const known = new Map<string, number[]>();
  for (const f of before) {
    const key = keyOf(f);
    const left = known.get(key) ?? [0, 0, 0, 0];
    const rank = SEVERITY_RANK[f.severity];
    left[rank] = (left[rank] ?? 0) + 1;
    known.set(key, left);
  }
  const introduced = new Set<string>();
  // Severest first, each taking the mildest match that still covers it, which leaves the others for the rest.
  for (const f of [...now].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])) {
    const left = known.get(keyOf(f)) ?? [];
    const rank = left.findIndex((n, i) => n > 0 && i >= SEVERITY_RANK[f.severity]);
    if (rank < 0) introduced.add(f.id);
    else left[rank] = (left[rank] ?? 0) - 1;
  }
  return now.filter((f) => introduced.has(f.id)).map((f) => f.id);
}
