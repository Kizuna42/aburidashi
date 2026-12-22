/** Characters a reader cannot see: controls, format characters, variation selectors and other ignorables. */
export const INVISIBLE = /[\p{Cc}\p{Cf}\p{Variation_Selector}\p{Default_Ignorable_Code_Point}]/u;
/** What visibleLine() replaces: INVISIBLE, plus the Unicode line breaks and lone surrogates. */
const UNSAFE_IN_A_LINE =
  /[\p{Cc}\p{Cf}\p{Variation_Selector}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\p{Cs}]/gu;

export function codePointLabel(ch: string): string {
  return `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * Untrusted text as one line that shows everything in it: line breaks, terminal escapes, bidi controls and
 * invisible characters become ⟦U+XXXX⟧, so the text can neither start a line of its own nor reorder or hide
 * its surroundings. Markup is not escaped; that is up to the format it goes into.
 */
export function visibleLine(text: string): string {
  return text.replace(UNSAFE_IN_A_LINE, (ch) => `⟦${codePointLabel(ch)}⟧`);
}
