import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const asset = (name: string) => fileURLToPath(new URL(`../assets/${name}`, import.meta.url));

export interface Netpbm {
  magic: string;
  width: number;
  height: number;
  data: Uint8Array;
}

/** Reads the binary netpbm files that pdftoppm writes (P4, P5, P6). */
export function readNetpbm(bytes: Uint8Array): Netpbm {
  let at = 0;
  const tokens: string[] = [];
  const count = bytes[1] === 0x34 ? 3 : 4;
  while (tokens.length < count) {
    let token = '';
    while (at < bytes.length && (bytes[at] ?? 0) > 32)
      token += String.fromCharCode(bytes[at++] ?? 0);
    at++;
    if (token) tokens.push(token);
  }
  const [magic = '', width, height] = tokens;
  return { magic, width: Number(width), height: Number(height), data: bytes.subarray(at) };
}

/** A grey page as a black-and-white scan (P4: one bit per pixel, 1 is black). */
export function writePbm(pgm: Uint8Array): Uint8Array {
  const { width, height, data } = readNetpbm(pgm);
  const stride = Math.ceil(width / 8);
  const bits = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * stride + (x >> 3);
      if ((data[y * width + x] ?? 255) < 160) bits[at] = (bits[at] ?? 0) | (0x80 >> (x & 7));
    }
  }
  return Buffer.concat([Buffer.from(`P4\n${width} ${height}\n`), bits]);
}

export const readAsset = (name: string): Uint8Array => readFileSync(asset(name));
