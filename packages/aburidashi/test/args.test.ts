import type { CheckId } from '@aburidashi/core';
import { describe, expect, it } from 'vitest';
import { parseOptions, UsageError } from '../src/args';

/** Whether a check can be 'partial' or 'skipped' for these formats. A new check in core must be added here. */
const CAN_BE_INCOMPLETE: Record<CheckId, boolean> = {
  unicode: false,
  phrases: false,
  'pdf-perception': true,
  'pdf-structure': true,
  'pdf-metadata': true,
  'pdf-annotations': true,
  'pdf-layers': true,
  'docx-runs': true,
  'docx-comments': true,
  'docx-metadata': true,
  'docx-embedded': true,
  'html-computed-style': false,
  'html-source': false,
  'md-source': false,
  ocr: true,
  'glyph-remap': false,
};

const DEFAULTS = {
  paths: ['a'],
  failOn: 'high',
  format: 'text',
  accept: [],
  exclude: [],
  timeoutMs: 120_000,
  redact: false,
};

describe('parseOptions', () => {
  it('has the documented defaults', () => {
    expect(parseOptions(['a'])).toEqual(DEFAULTS);
  });

  it('reads every option', () => {
    const args =
      '--fail-on never --format json --output o.json --since HEAD^1 --accept ocr,pdf-layers --accept ocr --exclude x --exclude y/z --timeout 3600 --redact a b';
    expect(parseOptions(args.split(' '))).toEqual({
      paths: ['a', 'b'],
      failOn: 'never',
      format: 'json',
      output: 'o.json',
      since: 'HEAD^1',
      accept: ['ocr', 'pdf-layers'],
      exclude: ['x', 'y/z'],
      timeoutMs: 3_600_000,
      redact: true,
    });
  });

  it.each(Object.entries(CAN_BE_INCOMPLETE))('--accept %s: %s', (check, accepted) => {
    const parse = () => parseOptions(['--accept', check, 'a']);
    if (accepted) expect(parse()).toMatchObject({ accept: [check] });
    else expect(parse).toThrow(UsageError);
  });

  it('needs no path with --since, and takes a path that starts with - after --', () => {
    expect(parseOptions(['--since', 'main'])).toMatchObject({ paths: [], since: 'main' });
    expect(parseOptions(['--', '-a.md'])).toMatchObject({ paths: ['-a.md'] });
  });

  it('answers --help and --version whatever else is given', () => {
    expect(parseOptions(['--help'])).toBe('help');
    expect(parseOptions(['--version', 'a'])).toBe('version');
  });

  it.each([
    [[]],
    [['--fail-on', 'low', 'a']],
    [['--format', 'sarif', 'a']],
    [['--accept', 'unicode', 'a']],
    [['--accept', 'ocr,', 'a']],
    [['--accept', 'all', 'a']],
    [['--timeout', '0', 'a']],
    [['--timeout', '3601', 'a']],
    [['--timeout', '1.5', 'a']],
    [['--timeout', '1e2', 'a']],
    [['--exclude', '', 'a']],
    [['--output', '', 'a']],
    [['--strict', 'a']],
    [['--since']],
    [['--since', '-x']],
    [['--redact=yes', 'a']],
  ])('refuses %j', (args) => {
    expect(() => parseOptions(args)).toThrow(UsageError);
  });
});
