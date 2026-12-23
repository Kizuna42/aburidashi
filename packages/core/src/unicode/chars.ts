/**
 * Code point classes the Unicode scanner works with. Classification is by numeric range so the hot loop
 * never builds strings for ordinary characters; script tests (regexes) only run next to a suspicious char.
 */
export type CharClass =
  | 'tag' // U+E0000–E007F
  | 'vs' // variation selectors U+FE00–FE0F, U+E0100–E01EF
  | 'zw' // zero-width characters and bidi marks
  | 'bidi' // bidi embeddings, overrides and isolates
  | 'format'; // other invisible or blank-rendering characters

export function classify(cp: number): CharClass | null {
  if (cp < 0xad) return null;
  if (cp <= 0xffff) {
    if (cp >= 0x3165 && cp < 0xfe00) return null;
    if (cp === 0xad) return 'format';
    if (cp === 0x34f || cp === 0x61c) return 'zw';
    if (cp === 0x115f || cp === 0x1160 || cp === 0x17b4 || cp === 0x17b5) return 'format';
    if (cp >= 0x180b && cp <= 0x180f) return cp === 0x180e ? 'zw' : 'format';
    if (cp >= 0x200b && cp <= 0x200f) return 'zw';
    if (cp >= 0x202a && cp <= 0x202e) return 'bidi';
    if (cp >= 0x2060 && cp <= 0x2064) return 'zw';
    if (cp >= 0x2066 && cp <= 0x2069) return 'bidi';
    if (cp >= 0x206a && cp <= 0x206f) return 'format';
    if (cp === 0x2800 || cp === 0x3164) return 'format';
    if (cp >= 0xfe00 && cp <= 0xfe0f) return 'vs';
    if (cp === 0xfeff) return 'zw';
    if (cp === 0xffa0 || (cp >= 0xfff9 && cp <= 0xfffb)) return 'format';
    return null;
  }
  if (cp >= 0xe0000 && cp <= 0xe007f) return 'tag';
  if (cp >= 0xe0100 && cp <= 0xe01ef) return 'vs';
  if ((cp >= 0x1bca0 && cp <= 0x1bca3) || (cp >= 0x1d173 && cp <= 0x1d17a)) return 'format';
  return null;
}

export const ZWSP = 0x200b;
export const ZWNJ = 0x200c;
export const ZWJ = 0x200d;
export const BOM = 0xfeff;
export const BRAILLE_BLANK = 0x2800;
export const SOFT_HYPHEN = 0xad;
export const WAVING_BLACK_FLAG = 0x1f3f4;
export const CANCEL_TAG = 0xe007f;

export function isBidiMark(cp: number): boolean {
  return cp === 0x200e || cp === 0x200f || cp === 0x61c;
}

/** Hangul fillers and the braille blank render as empty space rather than not at all. */
export function rendersBlank(cp: number): boolean {
  return cp === 0x115f || cp === 0x1160 || cp === 0x3164 || cp === 0xffa0 || cp === BRAILLE_BLANK;
}

export function isHangulJamo(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x11ff) ||
    (cp >= 0xa960 && cp <= 0xa97f) ||
    (cp >= 0xd7b0 && cp <= 0xd7ff)
  );
}

export function isBraillePattern(cp: number): boolean {
  return cp > BRAILLE_BLANK && cp <= 0x28ff;
}

const HAN = /\p{Script=Han}/u;
const EMOJI_OR_SYMBOL = /[\p{Emoji}\p{Extended_Pictographic}\p{S}]/u;
/** Scripts with standardized variation sequences (besides Han and emoji). */
const SVS_SCRIPT = /[\p{Script=Myanmar}\p{Script=Phags_Pa}\p{Script=Manichaean}]/u;
const MONGOLIAN = /\p{Script=Mongolian}/u;
const ASCII_OR_CJK =
  /[A-Za-z0-9０-９Ａ-Ｚａ-ｚ\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
const RTL_LETTER =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}]/u;

function matches(re: RegExp, cp: number): boolean {
  return cp >= 0 && re.test(String.fromCodePoint(cp));
}

export const isHan = (cp: number): boolean => matches(HAN, cp);
export const isHiragana = (cp: number): boolean => matches(/\p{Script=Hiragana}/u, cp);
export const isMongolian = (cp: number): boolean => matches(MONGOLIAN, cp);
export const isAsciiOrCjkLetter = (cp: number): boolean => matches(ASCII_OR_CJK, cp);
export const hasRtlLetter = (s: string): boolean => RTL_LETTER.test(s);

/**
 * Whether a single variation selector right after base is a real variation sequence:
 * any selector after a Han ideograph (IVS / CJK compatibility SVS), and U+FE00–FE0F after an emoji, a symbol
 * (emoji/text presentation, math SVS) or a script that has standardized variants.
 */
export function isLegitVariation(base: number, selector: number): boolean {
  if (base < 0) return false;
  if (isHan(base)) return true;
  if (selector > 0xfe0f) return false;
  return matches(EMOJI_OR_SYMBOL, base) || matches(SVS_SCRIPT, base);
}

/** The code point that ends right before UTF-16 index i, or -1 at the start. */
export function codePointBefore(text: string, i: number): number {
  if (i <= 0) return -1;
  const low = text.charCodeAt(i - 1);
  if (low >= 0xdc00 && low <= 0xdfff && i >= 2) {
    const high = text.charCodeAt(i - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.codePointAt(i - 2) ?? -1;
  }
  return low;
}

/** The code point starting at UTF-16 index i, or -1 past the end. */
export function codePointAt(text: string, i: number): number {
  return i < text.length ? (text.codePointAt(i) ?? -1) : -1;
}

export function codePoints(s: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.length; ) {
    const cp = s.codePointAt(i) ?? 0;
    out.push(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  return out;
}

export function codepointLabel(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** 'U+E0049 U+E0067 …' — the first 8 code points, with an ellipsis when there are more. */
export function codepointList(cps: readonly number[], max = 8): string {
  const head = cps.slice(0, max).map(codepointLabel).join(' ');
  return cps.length > max ? `${head} …` : head;
}

/** Non-whitespace code points. */
export function nonSpaceLength(s: string): number {
  const stripped = s.replace(/\s+/gu, '');
  let n = stripped.length;
  for (let i = 1; i < stripped.length; i++) {
    const c = stripped.charCodeAt(i);
    const prev = stripped.charCodeAt(i - 1);
    if (c >= 0xdc00 && c <= 0xdfff && prev >= 0xd800 && prev <= 0xdbff) n--;
  }
  return n;
}
