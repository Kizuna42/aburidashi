import { lineColumnAt } from '@aburidashi/core';
import { describe, expect, it } from 'vitest';
import { lineColumnsAt } from './lines';

describe('lineColumnsAt', () => {
  it('agrees with core lineColumnAt on every offset (LF, CRLF, lone CR, astral characters)', () => {
    const texts = [
      'abc\ndef\r\nghi\rjkl',
      '\r\n\r\n',
      `a${String.fromCodePoint(0x1f600)}b\n${String.fromCodePoint(0xe0041)}c`,
      '\n\nx',
      '',
    ];
    for (const text of texts) {
      const offsets = Array.from({ length: text.length + 1 }, (_, i) => i);
      const got = lineColumnsAt(text, offsets);
      for (const o of offsets)
        expect(got.get(o), `offset ${o} of ${JSON.stringify(text)}`).toEqual(lineColumnAt(text, o));
    }
  });

  it('answers unsorted and repeated offsets', () => {
    const got = lineColumnsAt('ab\ncd', [4, 0, 4, 3]);
    expect(got.get(4)).toEqual({ line: 2, column: 2 });
    expect(got.get(0)).toEqual({ line: 1, column: 1 });
    expect(got.get(3)).toEqual({ line: 2, column: 1 });
  });

  it('stays linear: 20,000 offsets into a 1 MB single-line document', () => {
    const text = 'x'.repeat(1_000_000);
    const offsets = Array.from({ length: 20_000 }, (_, i) => i * 50);
    const start = performance.now();
    const got = lineColumnsAt(text, offsets);
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(got.get(999_950)).toEqual({ line: 1, column: 999_951 });
  });
});
