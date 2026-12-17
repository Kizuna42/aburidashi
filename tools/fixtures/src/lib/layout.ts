/** Line breaking for mixed Japanese/English text: kinsoku-aware, greedy, measured with the real font. */

/** Characters that must not start a line (行頭禁則). */
const NO_START = new Set([
  ...'、。，．,.・：；:;？！?!ー－）)」』】〕〉》］｝’”〜…‥ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々％%',
]);
/** Characters that must not end a line (行末禁則). */
const NO_END = new Set([...'（(「『【〔〈《［｛‘“']);
/** Printable ASCII run without spaces (an English word, number, path or URL). */
const TOKEN = /[!-~]+|\s+|./gsu;

/**
 * Splits text into lines no wider than `maxWidth` (`firstWidth` for the very first line, e.g. after an
 * indent). Words are never split unless longer than a line. '\n' forces a break.
 */
export function wrap(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
  firstWidth = maxWidth,
): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    lines.push(
      ...wrapParagraph(para, lines.length === 0 ? firstWidth : maxWidth, maxWidth, measure),
    );
  }
  return lines;
}

function wrapParagraph(
  text: string,
  firstWidth: number,
  restWidth: number,
  measure: (s: string) => number,
): string[] {
  const segments = glue(text.match(TOKEN) ?? []);
  const lines: string[] = [];
  let line = '';
  let space = '';
  for (const seg of segments) {
    const maxWidth = lines.length === 0 ? firstWidth : restWidth;
    if (/^\s+$/u.test(seg)) {
      if (line) space = ' ';
      continue;
    }
    const candidate = line ? line + space + seg : seg;
    if (measure(candidate) <= maxWidth + 0.01) {
      line = candidate;
    } else if (!line) {
      const parts = hardBreak(seg, maxWidth, measure);
      lines.push(...parts.slice(0, -1));
      line = parts[parts.length - 1] ?? '';
    } else {
      lines.push(line);
      line = measure(seg) <= maxWidth ? seg : '';
      if (!line) {
        const parts = hardBreak(seg, maxWidth, measure);
        lines.push(...parts.slice(0, -1));
        line = parts[parts.length - 1] ?? '';
      }
    }
    space = '';
  }
  if (line || lines.length === 0) lines.push(line);
  return lines;
}

/** Joins tokens that kinsoku forbids separating. Whitespace tokens stay separate (break opportunities). */
function glue(tokens: string[]): string[] {
  const out: string[] = [];
  let carry = '';
  for (const t of tokens) {
    const isSpace = /^\s+$/u.test(t);
    if (isSpace) {
      if (carry) {
        out.push(carry);
        carry = '';
      }
      out.push(t);
      continue;
    }
    const first = [...t][0] ?? '';
    const last = out[out.length - 1];
    if (!carry && last !== undefined && !/^\s+$/u.test(last) && NO_START.has(first)) {
      out[out.length - 1] = last + t;
    } else {
      out.push(carry + t);
      carry = '';
    }
    const end = [...t].at(-1) ?? '';
    if (NO_END.has(end)) carry = out.pop() ?? '';
  }
  if (carry) out.push(carry);
  return out;
}

function hardBreak(seg: string, maxWidth: number, measure: (s: string) => number): string[] {
  const parts: string[] = [];
  let cur = '';
  for (const ch of seg) {
    if (cur && measure(cur + ch) > maxWidth) {
      parts.push(cur);
      cur = '';
    }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}
