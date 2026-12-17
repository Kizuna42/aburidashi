/** Invisible / format code points a human never sees but a tokenizer keeps. */
const INVISIBLE_RUN =
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: the class deliberately lists lone combining marks and selectors
  /[\u{00AD}\u{034F}\u{061C}\u{115F}\u{1160}\u{17B4}\u{17B5}\u{180B}-\u{180F}\u{200B}-\u{200F}\u{202A}-\u{202E}\u{2060}-\u{206F}\u{3164}\u{FE00}-\u{FE0F}\u{FEFF}\u{FFA0}\u{FFF0}-\u{FFF8}\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]+/gu;

const HAN = /\p{Script=Han}$/u;
const VARIATION_SELECTOR = (cp: number) =>
  (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef);

const NAMES: ReadonlyMap<number, string> = new Map([
  [0x00ad, 'SHY'],
  [0x034f, 'CGJ'],
  [0x061c, 'ALM'],
  [0x200b, 'ZWSP'],
  [0x200c, 'ZWNJ'],
  [0x200d, 'ZWJ'],
  [0x200e, 'LRM'],
  [0x200f, 'RLM'],
  [0x202a, 'LRE'],
  [0x202b, 'RLE'],
  [0x202c, 'PDF'],
  [0x202d, 'LRO'],
  [0x202e, 'RLO'],
  [0x2060, 'WJ'],
  [0x2066, 'LRI'],
  [0x2067, 'RLI'],
  [0x2068, 'FSI'],
  [0x2069, 'PDI'],
  [0xfeff, 'BOM'],
]);

export type Piece =
  { kind: 'text'; text: string } | { kind: 'invisible'; text: string; codepoints: number[] };

export function hex(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Short mnemonic for a code point, e.g. ZWSP, RLO, TAG 'A'. */
export function codepointName(cp: number): string | undefined {
  if (cp >= 0xe0020 && cp <= 0xe007e) return `TAG ${String.fromCodePoint(cp - 0xe0000)}`;
  if (cp >= 0xe0000 && cp <= 0xe007f) return 'TAG';
  if (VARIATION_SELECTOR(cp)) return 'VS';
  return NAMES.get(cp);
}

/**
 * Splits text into visible text and runs of invisible code points. A variation selector directly after a Han
 * ideograph is a legitimate ideographic variation sequence and stays part of the text (rendered as a glyph).
 */
export function splitInvisible(text: string): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  const pushText = (s: string) => {
    if (!s) return;
    const prev = out[out.length - 1];
    if (prev?.kind === 'text') prev.text += s;
    else out.push({ kind: 'text', text: s });
  };
  for (const m of text.matchAll(INVISIBLE_RUN)) {
    const start = m.index ?? 0;
    pushText(text.slice(last, start));
    let run = m[0];
    const first = run.codePointAt(0) ?? 0;
    if (VARIATION_SELECTOR(first) && HAN.test(text.slice(0, start))) {
      const firstLen = first > 0xffff ? 2 : 1;
      pushText(run.slice(0, firstLen));
      run = run.slice(firstLen);
    }
    if (run) {
      out.push({
        kind: 'invisible',
        text: run,
        codepoints: [...run].map((c) => c.codePointAt(0) ?? 0),
      });
    }
    last = start + m[0].length;
  }
  pushText(text.slice(last));
  return out;
}

export function hasInvisible(text: string): boolean {
  return splitInvisible(text).some((p) => p.kind === 'invisible');
}

/** Removes invisible runs (keeps legitimate ideographic variation sequences). */
export function visibleOnly(text: string): string {
  return splitInvisible(text)
    .filter((p) => p.kind === 'text')
    .map((p) => p.text)
    .join('');
}
