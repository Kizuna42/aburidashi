import { describe, expect, it } from 'vitest';
import { visibleLine } from '../src/visible';

const cp = (...points: number[]) => String.fromCodePoint(...points);

describe('visibleLine', () => {
  it('keeps ordinary text, Japanese and emoji included', () => {
    const text = `word/埋め込み 1.docx (a) ${cp(0x1f600)}`;
    expect(visibleLine(text)).toBe(text);
  });

  it.each([
    ['line feed', 0x0a, '⟦U+000A⟧'],
    ['carriage return', 0x0d, '⟦U+000D⟧'],
    ['escape (ANSI)', 0x1b, '⟦U+001B⟧'],
    ['next line', 0x85, '⟦U+0085⟧'],
    ['line separator', 0x2028, '⟦U+2028⟧'],
    ['paragraph separator', 0x2029, '⟦U+2029⟧'],
    ['right-to-left override', 0x202e, '⟦U+202E⟧'],
    ['zero width space', 0x200b, '⟦U+200B⟧'],
    ['tag letter', 0xe0041, '⟦U+E0041⟧'],
    ['variation selector', 0xfe0f, '⟦U+FE0F⟧'],
  ])('shows a %s', (_, point, shown) => {
    expect(visibleLine(`a${cp(point)}b`)).toBe(`a${shown}b`);
  });

  it('shows a lone surrogate', () => {
    expect(visibleLine(`a${String.fromCharCode(0xd800)}`)).toBe('a⟦U+D800⟧');
  });
});
