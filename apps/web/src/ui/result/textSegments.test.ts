import type { TextMark } from '@aburidashi/core';
import { describe, expect, it } from 'vitest';
import { splitLines } from './textSegments';

const mark = (start: number, end: number, id = 'f1'): TextMark => ({
  start,
  end,
  findingIds: [id],
  kind: 'hidden',
});

describe('splitLines', () => {
  it('returns one line per newline, including empty lines', () => {
    const lines = splitLines('a\n\nb', []);
    expect(lines.map((l) => l.map((p) => p.text).join(''))).toEqual(['a', '', 'b']);
  });

  it('cuts at mark boundaries and records covering marks', () => {
    const lines = splitLines('hello world', [mark(6, 11)]);
    expect(lines[0]?.map((p) => [p.text, p.marks.length])).toEqual([
      ['hello ', 0],
      ['world', 1],
    ]);
    expect(lines[0]?.[1]?.ending.length).toBe(1);
  });

  it('splits a multi-line mark into pieces on each line and ends it on the last', () => {
    const lines = splitLines('<!--a\nb-->x', [mark(0, 10)]);
    expect(lines[0]?.[0]?.marks.length).toBe(1);
    expect(lines[0]?.[0]?.ending.length).toBe(0);
    expect(lines[1]?.[0]?.text).toBe('b-->');
    expect(lines[1]?.[0]?.ending.length).toBe(1);
    expect(lines[1]?.[1]?.marks.length).toBe(0);
  });

  it('handles overlapping marks', () => {
    const lines = splitLines('abcdef', [mark(0, 4, 'a'), mark(2, 6, 'b')]);
    expect(lines[0]?.map((p) => p.marks.map((m) => m.findingIds[0]).join(''))).toEqual([
      'a',
      'ab',
      'b',
    ]);
  });

  it('ignores marks outside the text', () => {
    const lines = splitLines('abc', [mark(5, 9), mark(2, 2)]);
    expect(lines[0]?.every((p) => p.marks.length === 0)).toBe(true);
  });
});
