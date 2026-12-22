import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Report, Severity } from '../../packages/aburidashi/index.d.ts';
import type { Adapter } from '../src/adapter.ts';
import type { Level, ToolRecord } from '../src/score.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cli = fileURLToPath(new URL('../../packages/aburidashi/dist/cli.js', import.meta.url));
const ARGS = ['--format', 'json'];

/** By default the command fails from high, prints medium, and only counts info. */
const LEVEL: Record<Severity, Level> = {
  critical: 'alert',
  high: 'alert',
  medium: 'notice',
  info: 'unlisted',
};

type CliFile =
  | { path: string; status: 'scanned'; report: Report }
  | { path: string; status: 'failed'; error: { code: string; message: string } };

const optional = <T>(value: unknown, type: 'number' | 'string') =>
  typeof value === type ? (value as T) : undefined;

function toRecord(id: string, file: CliFile): ToolRecord {
  if (file.status === 'failed') {
    return {
      id,
      status: 'failed',
      detail: `${file.error.code}: ${file.error.message}`,
      reports: [],
    };
  }
  const { summary, findings, coverage } = file.report;
  const gaps = summary.incompleteChecks.map((check) => {
    const detail = coverage.find((c) => c.check === check)?.detail;
    return detail ? `${check}: ${detail}` : check;
  });
  return {
    id,
    status: summary.complete ? 'complete' : 'incomplete',
    detail: gaps.join('; ') || undefined,
    reports: findings.map((f) => ({
      level: LEVEL[f.severity],
      kind: `${f.technique} (${f.severity})`,
      text: f.text,
      decoded: f.decoded,
      page: optional<number>(f.location.page, 'number'),
      line: optional<number>(f.location.line, 'number'),
      part: optional<string>(f.location.part, 'string'),
    })),
  };
}

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

const adapter: Adapter = {
  name: 'aburidashi',
  describe() {
    const { version } = JSON.parse(
      readFileSync(new URL('../package.json', `file://${cli}`), 'utf8'),
    );
    const changed = git('status', '--porcelain', '--', 'packages');
    return {
      version,
      command: `aburidashi ${ARGS.join(' ')} <files>`,
      source: `commit ${git('rev-parse', '--short=12', 'HEAD')}${changed ? ' with local changes in packages/' : ''}`,
    };
  },
  run(inputs) {
    if (!existsSync(cli)) throw new Error('build it first: node packages/aburidashi/build.mjs');
    const paths = inputs.map((i) => relative(root, i.path));
    const { stdout, stderr, status } = spawnSync(process.execPath, [cli, ...ARGS, '--', ...paths], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 1 << 29,
    });
    // 1 is "findings" and 3 is "incomplete"; both come with a full result.
    if (status !== 0 && status !== 1 && status !== 3) throw new Error(`exit ${status}: ${stderr}`);
    const { files } = JSON.parse(stdout) as { files: CliFile[] };
    const byPath = new Map(files.map((f) => [f.path.replaceAll('\\', '/'), f]));
    return inputs.map(({ id }, i) => {
      const file = byPath.get((paths[i] ?? '').replaceAll('\\', '/'));
      if (!file) throw new Error(`no result for ${id}`);
      return toRecord(id, file);
    });
  },
};

export default adapter;
