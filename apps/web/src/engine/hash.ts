/** Lower-case hex SHA-256 of the bytes, computed locally with Web Crypto (secure contexts only). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('SHA-256 needs Web Crypto, which is only available on https:// or localhost');
  }
  // Web Crypto rejects views over a SharedArrayBuffer; copy those into a plain ArrayBuffer.
  const data =
    bytes.buffer instanceof ArrayBuffer
      ? (bytes as Uint8Array<ArrayBuffer>)
      : new Uint8Array(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return hex;
}
