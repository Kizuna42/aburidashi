/**
 * Line/column for many offsets in one pass over the text. Same rules as core's lineColumnAt (1-based;
 * LF, CRLF and lone CR end a line; columns count code points), but lineColumnAt rebuilds its line index
 * on every call, which made a page with thousands of findings quadratic in the HTML size.
 */
export function lineColumnsAt(
  text: string,
  offsets: readonly number[],
): Map<number, { line: number; column: number }> {
  const out = new Map<number, { line: number; column: number }>();
  const targets = [...new Set(offsets.map((o) => Math.max(0, Math.min(o, text.length))))].sort(
    (a, b) => a - b,
  );
  let line = 1;
  let column = 1;
  let i = 0;
  for (const target of targets) {
    while (i < target) {
      const c = text.charCodeAt(i);
      if (c === 0x0a || c === 0x0d) {
        if (c === 0x0d && text.charCodeAt(i + 1) === 0x0a) {
          // CRLF is one break; an offset between CR and LF still belongs to the line it ends.
          if (i + 1 >= target) {
            column++;
            i++;
            continue;
          }
          i++;
        }
        line++;
        column = 1;
      } else if (!(c >= 0xdc00 && c <= 0xdfff && column > 1 && isHigh(text.charCodeAt(i - 1)))) {
        column++;
      }
      i++;
    }
    out.set(target, { line, column });
  }
  for (const o of offsets) {
    const v = out.get(Math.max(0, Math.min(o, text.length)));
    if (v) out.set(o, v);
  }
  return out;
}

function isHigh(c: number): boolean {
  return c >= 0xd800 && c <= 0xdbff;
}
