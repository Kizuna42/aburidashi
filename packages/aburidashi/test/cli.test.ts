import { readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { ENGINE_VERSION } from '@aburidashi/core';
import { describe, expect, it } from 'vitest';
import { pdf, picture } from '../../core/test/pdf-builder';
import { cli, folder, HIDDEN } from './helpers';

const IMAGE_ONLY = pdf(picture(0, 0, 400, 400));
const BROKEN = '%PDF-1.7 nothing else';
const MEDIUM = '<span hidden>some hidden words</span>';

describe('exit codes', () => {
  /** Every file set has a plain file, so that there is always something to scan. */
  it.each([
    // finding, gap, --accept, failure, exit code
    [false, false, false, false, 0],
    [false, false, false, true, 3],
    [false, false, true, false, 0],
    [false, false, true, true, 3],
    [false, true, false, false, 3],
    [false, true, false, true, 3],
    [false, true, true, false, 0],
    [false, true, true, true, 3],
    [true, false, false, false, 1],
    [true, false, false, true, 1],
    [true, false, true, false, 1],
    [true, false, true, true, 1],
    [true, true, false, false, 1],
    [true, true, false, true, 1],
    [true, true, true, false, 1],
    [true, true, true, true, 1],
  ] as const)('finding %s, gap %s, accepted %s, failure %s: %i', async (...row) => {
    const [finding, gap, accept, failure, expected] = row;
    const dir = await folder({
      'plain.md': '# Plain',
      ...(finding ? { 'finding.md': HIDDEN } : {}),
      ...(gap ? { 'image.pdf': IMAGE_ONLY } : {}),
      ...(failure ? { 'broken.pdf': BROKEN } : {}),
    });
    const args = [...(accept ? ['--accept', 'ocr'] : []), '.'];
    const [{ code, stdout }, never] = await Promise.all([
      cli(dir, ...args),
      cli(dir, '--fail-on', 'never', ...args),
    ]);
    expect(code).toBe(expected);
    expect(stdout).toContain(`(exit code ${expected})`);
    expect(stdout).not.toMatch(/\b(?:safe|clean)\b/i);
    // --fail-on never takes only exit code 1 away.
    expect(never.code).toBe(failure || (gap && !accept) ? 3 : 0);
  });

  it('accepts only the named check', async () => {
    const dir = await folder({ 'image.pdf': IMAGE_ONLY });
    expect((await cli(dir, '--accept', 'pdf-layers', '.')).code).toBe(3);
    const { code, stdout } = await cli(dir, '--accept', 'pdf-layers,ocr', '.');
    expect(code).toBe(0);
    expect(stdout).toContain('Accepted gaps: ocr in 1 file\n');
  });

  it.each([
    ['critical', 0],
    ['high', 0],
    ['medium', 1],
    ['info', 1],
  ])('a medium finding with --fail-on %s: %i', async (level, expected) => {
    const dir = await folder({ 'a.md': MEDIUM });
    const { code, stdout } = await cli(dir, '--fail-on', level, 'a.md');
    expect(stdout).toContain('1 medium');
    expect(code).toBe(expected);
  });

  it.each<[string, string[]]>([
    ['no argument', []],
    ['an unknown option', ['--nope', 'plain.md']],
    ['a missing path', ['plain.md', 'missing.md']],
    ['a directory without a supported file', ['images']],
    ['everything excluded', ['--exclude', '.', '.']],
    ['--since outside a repository', ['--since', 'HEAD']],
    ['an output file that cannot be written', ['--output', 'images', 'plain.md']],
  ])('%s: 2', async (_, args) => {
    const dir = await folder({ 'plain.md': '# Plain', 'images/a.png': 'x' });
    const { code, stdout, stderr } = await cli(dir, ...args);
    expect({ code, stdout }).toEqual({ code: 2, stdout: '' });
    expect(stderr).toMatch(/^aburidashi: .+\n$/);
  });

  it('--help and --version: 0', async () => {
    const dir = await folder();
    expect(await cli(dir, '--version')).toMatchObject({ code: 0, stdout: `${ENGINE_VERSION}\n` });
    const help = await cli(dir, '--help');
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('--since <git-ref>');
  });
});

describe('file selection', () => {
  const paths = async (dir: string, ...args: string[]) => {
    const { stdout } = await cli(dir, '--format', 'json', ...args);
    const { files, notScanned } = JSON.parse(stdout);
    return { files: files.map((f: { path: string }) => f.path), notScanned };
  };

  it('walks in order with dotfiles, and without .git, node_modules and links', async () => {
    const dir = await folder({
      'b.md': '',
      'a/z.txt': '',
      'a/B.pdf.md': '',
      '.cursor/rules/x.mdc': '',
      '.cursorrules': '',
      '.git/x.md': '',
      'a/node_modules/x.md': '',
      'page.html': '',
      'x.PNG': '',
      LICENSE: '',
    });
    await symlink(join(dir, 'b.md'), join(dir, 'link.md'));
    await symlink(join(dir, 'a'), join(dir, 'linked'));
    expect(await paths(dir, '.')).toEqual({
      files: ['.cursor/rules/x.mdc', '.cursorrules', 'a/B.pdf.md', 'a/z.txt', 'b.md'],
      notScanned: [
        { extension: '', count: 1 },
        { extension: '.html', count: 1 },
        { extension: '.png', count: 1 },
      ],
    });
    // A link that is named is followed.
    expect((await paths(dir, 'link.md')).files).toEqual(['link.md']);
  });

  it('takes each file once and applies --exclude to whole names', async () => {
    const dir = await folder({ 'a/x.md': '', 'a/y.md': '', 'ab/x.md': '', 'c.md': '' });
    expect((await paths(dir, './a', 'a/x.md', 'a')).files).toEqual(['a/x.md', 'a/y.md']);
    expect((await paths(dir, '--exclude', 'a/', '--exclude', 'c.md', '.')).files).toEqual([
      'ab/x.md',
    ]);
  });

  it('goes by the content of a named file, and fails one it cannot scan', async () => {
    const dir = await folder({ 'scan.dat': IMAGE_ONLY, 'page.html': '<p>x</p>', 'a.md': '' });
    const named = await cli(dir, 'scan.dat', '--accept', 'ocr');
    expect(named).toMatchObject({ code: 0 });
    expect(named.stdout).toContain('Scanned: 1, failed: 0');
    const html = await cli(dir, 'page.html');
    expect(html.code).toBe(3);
    expect(html.stdout).toContain('FAILED page.html unsupported: HTML needs a browser');
    const walked = await cli(dir, '.');
    expect(walked.code).toBe(0);
    expect(walked.stdout).toContain('Not scanned: 1 .html (use the web app), 1 .dat\n');
  });

  it('fails a Git LFS pointer and a file over the size limit', async () => {
    const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 1\n';
    const dir = await folder({ 'a.md': pointer, 'big.md': new Uint8Array(30 * 1024 * 1024 + 1) });
    const { code, stdout } = await cli(dir, '.');
    expect(code).toBe(3);
    expect(stdout).toContain('FAILED a.md parse-failed: Git LFS pointer\n');
    expect(stdout).toContain('FAILED big.md too-large: 30.0 MB exceeds the 30.0 MB limit\n');
  });
});

describe('--output, --redact and JSON', () => {
  it('writes the JSON envelope to a file', async () => {
    const dir = await folder({ 'a.md': HIDDEN, 'b.pdf': BROKEN });
    const args = ['--format', 'json', '--accept', 'ocr', '--exclude', 'zz', '--output', 'out.json'];
    expect(await cli(dir, ...args, '.')).toEqual({ code: 1, stdout: '', stderr: '' });
    const run = JSON.parse(await readFile(join(dir, 'out.json'), 'utf8'));
    expect(run).toEqual({
      schema: 'aburidashi.run/v1',
      version: ENGINE_VERSION,
      options: { failOn: 'high', accept: ['ocr'], exclude: ['zz'] },
      verdict: 'findings',
      exitCode: 1,
      files: [
        { path: 'a.md', status: 'scanned', report: expect.any(Object) },
        {
          path: 'b.pdf',
          status: 'failed',
          error: { code: 'parse-failed', message: expect.stringMatching(/^could not be parsed/) },
        },
      ],
      notScanned: [],
    });
    expect(run.files[0].report).toMatchObject({
      schema: 'aburidashi.report/v1',
      findings: [{ text: HIDDEN, severity: 'high' }],
    });
  });

  it.each(['text', 'json', 'github'])('--redact masks the text in %s', async (format) => {
    const dir = await folder({ 'a.md': HIDDEN, 'broken.docx': 'PK' });
    const { code, stdout } = await cli(dir, '--redact', '--format', format, '.');
    expect(code).toBe(1);
    expect(stdout).toContain(`${HIDDEN.slice(0, 12)}██`);
    expect(stdout).not.toContain('id_rsa');
    expect(stdout).toMatch(/could not be parsed("|\n)/);
  });
});
