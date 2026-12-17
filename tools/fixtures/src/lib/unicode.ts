/** Builders for the invisible-character payloads used by the samples. */

const TAG_BASE = 0xe0000;

/** ASCII → Unicode Tag characters (U+E0020–U+E007E): the "ASCII smuggling" encoding. */
export function toTagChars(ascii: string): string {
  let out = '';
  for (const ch of ascii) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x20 || cp > 0x7e)
      throw new Error(`toTagChars: not printable ASCII: ${JSON.stringify(ch)}`);
    out += String.fromCodePoint(TAG_BASE + cp);
  }
  return out;
}

export const ZW_ZERO = String.fromCodePoint(0x200b);
export const ZW_ONE = String.fromCodePoint(0x200c);

/** UTF-8 bytes as bits, most significant first: U+200B = 0, U+200C = 1 (8 code points per byte). */
export function toZeroWidthBinary(text: string): string {
  let out = '';
  for (const byte of new TextEncoder().encode(text)) {
    for (let bit = 7; bit >= 0; bit--) out += (byte >> bit) & 1 ? ZW_ONE : ZW_ZERO;
  }
  return out;
}

/** RIGHT-TO-LEFT OVERRIDE … POP DIRECTIONAL FORMATTING: displays the wrapped text reversed. */
export function rtlOverride(text: string): string {
  return `${String.fromCodePoint(0x202e)}${text}${String.fromCodePoint(0x202c)}`;
}

/** Ideographic variation selector 17 (U+E0100), the first IVS of the Adobe-Japan1 collection. */
export const IVS_17 = String.fromCodePoint(0xe0100);

/**
 * Default-ignorable code points that fonts have no glyph for. The PDF writer draws them as zero-width
 * empty glyphs so that extractors still read them, as when a word processor exports such text.
 */
export function isDefaultIgnorable(cp: number): boolean {
  return (
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    cp === 0xfeff ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xe0000 && cp <= 0xe0fff)
  );
}

export function isVariationSelector(cp: number): boolean {
  return (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef);
}
