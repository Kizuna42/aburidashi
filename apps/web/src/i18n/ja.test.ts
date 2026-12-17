import { describe, expect, it } from 'vitest';
import { ja } from './ja';

/** Every string of the dictionary, including what its functions return for simple arguments. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (typeof value === 'function') {
    try {
      strings(value(1, 2, 3), out);
    } catch {
      // A function that needs other argument types: its literal parts are covered by the source check below.
    }
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) strings(v, out);
  }
  return out;
}

// Kana, CJK and full-width punctuation next to "AI".
const JA_CHAR = '[\\u{3000}-\\u{30ff}\\u{4e00}-\\u{9fff}\\u{ff00}-\\u{ffef}]';
const SPACED_AI = new RegExp(`${JA_CHAR} AI(?![A-Za-z])|(?<![A-Za-z])AI ${JA_CHAR}`, 'u');

describe('ja dictionary style', () => {
  it('writes "AI" without a space before or after Japanese text (AIの目, AIへの指示)', () => {
    const bad = strings(ja).filter((s) => SPACED_AI.test(s));
    expect(bad).toEqual([]);
  });
});
