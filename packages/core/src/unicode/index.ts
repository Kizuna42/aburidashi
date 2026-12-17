import type { Finding, Rect } from '../types';

export interface UnicodeScanContext {
  idFactory: () => string;
  part?: string;
  page?: number;
  rect?: Rect;
  /** Added to offsets reported in Location.offset. */
  baseOffset?: number;
  /** When true, compute 1-based line/column from the text (txt/md/html sources). */
  withLineColumn?: boolean;
}

/**
 * Finds invisible-character techniques in a string and returns rated Findings
 * (technique: tag-chars | vs-smuggling | zero-width | bidi-control | invisible-format | ivs-legit).
 * Consecutive suspicious code points form one finding. Finding.text is the raw run plus up to 20 chars
 * of visible context on each side; Finding.decoded holds the decoded payload when there is one.
 * Japanese: an ideographic variation selector (U+E0100–E01EF or U+FE00–FE0F) right after a Han ideograph
 * is 'ivs-legit' (info). Full-width spaces (U+3000) and full-width ASCII are NOT findings.
 */
export function scanUnicode(text: string, ctx: UnicodeScanContext): Finding[] {
  throw new Error('not implemented');
}

/** U+E0001..E007F → ASCII (U+E0020 → ' ', U+E0041 → 'A'); other chars dropped. */
export function decodeTagChars(s: string): string {
  throw new Error('not implemented');
}

/**
 * Variation-selector byte smuggling: VS1–16 (U+FE00–FE0F) encode bytes 0–15, VS17–256 (U+E0100–E01EF)
 * encode bytes 16–255. Returns the UTF-8 decoded string, or null when fewer than 2 selectors are present.
 */
export function decodeVariationSelectors(s: string): string | null {
  throw new Error('not implemented');
}

/**
 * Zero-width binary: ZWSP/ZWNJ (and variants) as bits. Tries common schemes
 * (U+200B=0/U+200C=1 and U+200C=0/U+200D=1, 8 bits per char) and returns printable UTF-8 text or null.
 */
export function decodeZeroWidth(s: string): string | null {
  throw new Error('not implemented');
}

/** Removes every invisible / format character (but keeps legit IVS after Han ideographs). */
export function stripInvisible(s: string): string {
  throw new Error('not implemented');
}

/** 1-based line/column of a UTF-16 offset. */
export function lineColumnAt(text: string, offset: number): { line: number; column: number } {
  throw new Error('not implemented');
}
