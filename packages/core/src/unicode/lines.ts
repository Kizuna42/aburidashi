/**
 * Maps UTF-16 offsets to 1-based line/column. Line breaks: LF, CRLF and lone CR.
 * Columns count code points, so an astral character (emoji, tag character) is one column.
 * Queries in increasing offset order cost amortized O(1) even on a single very long line.
 */
export class LineIndex {
  private readonly text: string;
  private readonly starts: number[] = [0];
  private last = { line: 0, offset: 0, column: 1 };

  constructor(text: string) {
    this.text = text;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 0x0a) this.starts.push(i + 1);
      else if (c === 0x0d) {
        if (text.charCodeAt(i + 1) === 0x0a) i++;
        this.starts.push(i + 1);
      }
    }
  }

  at(offset: number): { line: number; column: number } {
    const target = Math.max(0, Math.min(offset, this.text.length));
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.starts[mid] ?? 0) <= target) lo = mid;
      else hi = mid - 1;
    }
    const lineStart = this.starts[lo] ?? 0;
    const resume = this.last.line === lo && this.last.offset <= target;
    let column = resume ? this.last.column : 1;
    for (let i = resume ? this.last.offset : lineStart; i < target; i++) {
      const c = this.text.charCodeAt(i);
      const isTrailingLow =
        c >= 0xdc00 && c <= 0xdfff && i > lineStart && isHighSurrogate(this.text.charCodeAt(i - 1));
      if (!isTrailingLow) column++;
    }
    this.last = { line: lo, offset: target, column };
    return { line: lo + 1, column };
  }
}

function isHighSurrogate(c: number): boolean {
  return c >= 0xd800 && c <= 0xdbff;
}
