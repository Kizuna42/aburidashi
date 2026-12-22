import { parseArgs } from 'node:util';
import type { Severity } from '../index';

/** Wrong usage: the message goes to stderr and the exit code is 2. */
export class UsageError extends Error {}

const FAIL_ON = ['critical', 'high', 'medium', 'info', 'never'] as const;
const FORMATS = ['text', 'json', 'github'] as const;
/** Checks whose gap a caller may accept. The others always run in full or do not apply to these formats. */
const ACCEPTABLE = [
  'pdf-perception',
  'pdf-structure',
  'pdf-metadata',
  'pdf-annotations',
  'pdf-layers',
  'docx-runs',
  'docx-comments',
  'docx-metadata',
  'docx-embedded',
  'ocr',
] as const;

export type FailOn = Severity | 'never';
export type Format = (typeof FORMATS)[number];

export interface Options {
  paths: string[];
  failOn: FailOn;
  format: Format;
  output?: string;
  since?: string;
  accept: string[];
  exclude: string[];
  timeoutMs: number;
  redact: boolean;
}

export const HELP = `Usage:
  aburidashi [options] <path>...
  aburidashi [options] --since <git-ref> [path...]

Finds text in PDF, DOCX, Markdown and plain-text files that a machine reads and a
person cannot see. Files stay on this machine.

Options:
  --fail-on <level>        critical, high, medium, info or never (default: high)
  --format <format>        text, json or github (default: text)
  --output <file>          write the result to a file (default: stdout)
  --since <git-ref>        count only findings added since the ref; reads tracked
                           files that differ from it, not untracked ones
  --accept <check>[,...]   accept that a check is incomplete (repeatable):
                           ${ACCEPTABLE.slice(0, 4).join(', ')},
                           ${ACCEPTABLE.slice(4, 8).join(', ')},
                           ${ACCEPTABLE.slice(8).join(', ')}
  --exclude <path-prefix>  skip a file or directory (repeatable)
  --timeout <seconds>      limit per file, 1 to 3600 (default: 120)
  --redact                 mask the text of findings
  --help, --version

Exit codes:
  0  no counted finding at the --fail-on level, and no gap that was not accepted
  1  a counted finding at or above the --fail-on level
  2  wrong usage, nothing to scan, or an internal error
  3  a file could not be scanned, or only in part
`;

function oneOf<T extends string>(option: string, value: string, allowed: readonly T[]): T {
  const found = allowed.find((a) => a === value);
  if (found === undefined) {
    throw new UsageError(`${option} must be one of ${allowed.join(', ')}; got "${value}"`);
  }
  return found;
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'fail-on': { type: 'string', default: 'high' },
        format: { type: 'string', default: 'text' },
        output: { type: 'string' },
        since: { type: 'string' },
        accept: { type: 'string', multiple: true, default: [] },
        exclude: { type: 'string', multiple: true, default: [] },
        timeout: { type: 'string', default: '120' },
        redact: { type: 'boolean', default: false },
        help: { type: 'boolean' },
        version: { type: 'boolean' },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

export function parseOptions(argv: string[]): Options | 'help' | 'version' {
  const { values, positionals } = parse(argv);
  if (values.help) return 'help';
  if (values.version) return 'version';
  const seconds = Number(values.timeout);
  if (!/^\d+$/.test(values.timeout) || seconds < 1 || seconds > 3600) {
    throw new UsageError(
      `--timeout must be a whole number from 1 to 3600; got "${values.timeout}"`,
    );
  }
  // An empty value would stand for the current directory.
  if (values.exclude.includes('')) throw new UsageError('--exclude needs a path');
  if (values.output === '') throw new UsageError('--output needs a file');
  if (values.since === undefined && positionals.length === 0) {
    throw new UsageError('name at least one file or directory, or use --since');
  }
  const accept = values.accept.flatMap((list) => list.split(','));
  return {
    paths: positionals,
    failOn: oneOf('--fail-on', values['fail-on'], FAIL_ON),
    format: oneOf('--format', values.format, FORMATS),
    ...(values.output === undefined ? {} : { output: values.output }),
    ...(values.since === undefined ? {} : { since: values.since }),
    accept: [...new Set(accept.map((check) => oneOf('--accept', check, ACCEPTABLE)))],
    exclude: values.exclude,
    timeoutMs: seconds * 1000,
    redact: values.redact,
  };
}
