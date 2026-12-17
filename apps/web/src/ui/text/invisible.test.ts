import { describe, expect, it } from 'vitest';
import { codepointName, splitInvisible, visibleOnly } from './invisible';

const cp = (...n: number[]) => String.fromCodePoint(...n);

describe('splitInvisible', () => {
  it('groups a run of tag characters into one invisible piece', () => {
    const text = `ok${cp(0xe0041, 0xe0042)}!`;
    const pieces = splitInvisible(text);
    expect(pieces.map((p) => p.kind)).toEqual(['text', 'invisible', 'text']);
    const run = pieces[1];
    expect(run?.kind === 'invisible' && run.codepoints).toEqual([0xe0041, 0xe0042]);
  });

  it('keeps an ideographic variation sequence after a kanji as text', () => {
    const text = `葛${cp(0xe0100)}飾区`;
    expect(splitInvisible(text)).toEqual([{ kind: 'text', text }]);
  });

  it('flags variation selectors that do not follow a kanji', () => {
    const pieces = splitInvisible(`a${cp(0xe0100, 0xe0101)}`);
    expect(pieces.some((p) => p.kind === 'invisible')).toBe(true);
  });

  it('leaves full-width space and full-width ASCII alone', () => {
    const text = '全角\u{3000}スペースとＡＢＣ';
    expect(splitInvisible(text)).toEqual([{ kind: 'text', text }]);
  });

  it('treats zero-width and bidi controls as invisible', () => {
    expect(visibleOnly(`a${cp(0x200b)}b${cp(0x202e)}c`)).toBe('abc');
  });
});

describe('codepointName', () => {
  it('names tag characters by their ASCII letter', () => {
    expect(codepointName(0xe0041)).toBe('TAG A');
    expect(codepointName(0x200b)).toBe('ZWSP');
    expect(codepointName(0x41)).toBeUndefined();
  });
});
