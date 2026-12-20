import type { TextMark } from '@aburidashi/core';
import { describe, expect, it } from 'vitest';
import { sourceSections, splitLines } from './textSegments';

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

  it('preserves input priority when a later start overlaps an earlier mark', () => {
    const lines = splitLines('abcdef', [
      mark(2, 4, 'first'),
      mark(-3, 4, 'second'),
      mark(2, 12, 'third'),
      mark(4, 6, 'last'),
    ]);
    const ids = (marks: TextMark[]) => marks.map((m) => m.findingIds[0]);
    expect(lines[0]?.map((p) => [p.text, ids(p.marks), ids(p.ending)])).toEqual([
      ['ab', ['second'], []],
      ['cd', ['first', 'second', 'third'], ['first', 'second']],
      ['ef', ['third', 'last'], ['third', 'last']],
    ]);
  });

  it('keeps decoded endings on the previous piece across blank lines', () => {
    const lines = splitLines('a\n\n\nb', [mark(0, 2, 'a'), mark(0, 4, 'b'), mark(4, 5, 'c')]);
    expect(lines[0]?.[0]?.ending.flatMap((m) => m.findingIds)).toEqual(['a', 'b']);
    expect(lines[3]?.[0]?.marks.flatMap((m) => m.findingIds)).toEqual(['c']);
  });

  it('ignores marks outside the text', () => {
    const lines = splitLines('abc', [mark(5, 9), mark(2, 2)]);
    expect(lines[0]?.every((p) => p.marks.length === 0)).toBe(true);
  });
});

describe('sourceSections', () => {
  it('keeps 4,000 plain lines together, independent of the much smaller markup budget', () => {
    const text = 'plain\n'.repeat(4000);
    const pages = sourceSections(splitLines(text, [])).sections;
    expect(pages.map(({ firstLine, lines }) => [firstLine, lines.length])).toEqual([
      [1, 4000],
      [4001, 1],
    ]);
  });
  it('keeps a long line intact across sections including overlaps and Unicode', () => {
    const lines = splitLines('A\na😀b漢c\nd', [mark(3, 5, 'a'), mark(5, 8, 'b'), mark(6, 7, 'c')]);
    const { sections, byFinding, first } = sourceSections(lines, 2);
    expect(sections.map((s) => s.firstLine)).toEqual([1, 2, 2, 3]);
    expect(first).toEqual({ section: 1, line: 2 });
    expect([...byFinding.entries()]).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 2],
    ]);
    expect(sections.flatMap((s) => s.lines.flat())).toEqual(lines.flat());
  });
  it('preserves blank lines, the last newline and the first location of a multi-line mark', () => {
    const lines = splitLines('\n\na\n\nb\n', [mark(2, 6)]);
    const { sections, byFinding } = sourceSections(lines, 2, 2);
    expect(sections.map((s) => s.firstLine)).toEqual([1, 3, 5]);
    expect(sections.flatMap((s) => s.lines)).toEqual(lines);
    expect(byFinding.get('f1')).toBe(1);
  });
});
