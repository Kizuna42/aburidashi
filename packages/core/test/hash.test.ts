import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/hash';

const enc = (s: string) => new TextEncoder().encode(s);

describe('sha256Hex', () => {
  it('hashes exactly the bytes of the view', async () => {
    const abc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(await sha256Hex(enc('abc'))).toBe(abc);
    expect(await sha256Hex(new Uint8Array([9, 9, ...enc('abc'), 9]).subarray(2, 5))).toBe(abc);
  });
});
