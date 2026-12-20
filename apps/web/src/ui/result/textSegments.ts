import type { TextMark } from '@aburidashi/core';

export interface Piece {
  start: number;
  end: number;
  text: string;
  marks: TextMark[];
  /** Marks that end exactly at this piece (decoded payloads are inserted after them). */
  ending: TextMark[];
}

/**
 * Cuts text at every mark boundary and every newline. Returns lines of pieces; each piece knows which
 * marks cover it. Overlapping marks are allowed; zero-length or out-of-range marks are ignored.
 */
export function splitLines(text: string, marks: readonly TextMark[]): Piece[][] {
  const valid = marks
    .map((m) => ({ ...m, start: Math.max(0, m.start), end: Math.min(text.length, m.end) }))
    .filter((m) => m.end > m.start);
  const cuts = new Set<number>([0, text.length]);
  const starts = new Map<number, TextMark[]>();
  const priority = new Map<TextMark, number>();
  for (const [i, m] of valid.entries()) {
    cuts.add(m.start);
    cuts.add(m.end);
    priority.set(m, i);
    const group = starts.get(m.start);
    if (group) group.push(m);
    else starts.set(m.start, [m]);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const lines: Piece[][] = [[]];
  let active: TextMark[] = [];
  let previous: Piece | undefined;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i] ?? 0;
    const b = points[i + 1] ?? 0;
    if (b <= a) continue;
    // Only overlapping marks can cover this interval. Preserve input order for click targets.
    active = active.filter((m) => m.end > a);
    const entering = starts.get(a);
    if (entering) {
      active = active.length
        ? active.concat(entering).sort((x, y) => (priority.get(x) ?? 0) - (priority.get(y) ?? 0))
        : entering;
    }
    const covering = active;
    const ending = covering.filter((m) => m.end === b);
    const chunk = text.slice(a, b);
    const parts = chunk.split('\n');
    let offset = a;
    for (const [j, part] of parts.entries()) {
      if (j > 0) lines.push([]);
      if (part) {
        const last = j === parts.length - 1;
        previous = {
          start: offset,
          end: offset + part.length,
          text: part,
          marks: covering,
          ending: last ? ending : [],
        };
        lines[lines.length - 1]?.push(previous);
      }
      offset += part.length + 1;
    }
    if (previous && chunk.endsWith('\n') && ending.length) {
      // a mark that ends right after a newline: attach its ending to the previous non-empty piece
      for (const mark of ending) previous.ending.push(mark);
    }
  }
  return lines;
}

interface SourceSection {
  firstLine: number;
  lines: Piece[][];
}

/** Bound the number of inline nodes even in minified HTML. Cut only between whole pieces so
 * decoding markers, UTF-16 offsets and the original line numbers stay with their text. */
export function sourceSections(lines: Piece[][], maxPieces = 1024, maxLines = 4000) {
  if (![maxPieces, maxLines].every((n) => Number.isSafeInteger(n) && n > 0))
    throw new RangeError('Empty section budget');
  // Plain documents only need the line limit. Keep browser find available over all 4,000 lines.
  if (lines.every((line) => line.length <= 1 && !line[0]?.marks.length && !line[0]?.ending.length))
    maxPieces = maxLines;
  const sections: SourceSection[] = [];
  const byFinding = new Map<string, number>();
  let first: { section: number; line: number } | undefined;
  let used = 0;
  for (const [i, line] of lines.entries()) {
    let part = sections.at(-1);
    let from = 0;
    // Keep ordinary lines together. A line longer than a section can fill the remaining space.
    do {
      const moveLine = line.length <= maxPieces && used + line.length > maxPieces;
      if (!part || part.lines.length >= maxLines || used === maxPieces || moveLine) {
        part = { firstLine: i + 1, lines: [] };
        sections.push(part);
        used = 0;
      }
      const pieces = line.length > maxPieces ? line.slice(from, from + maxPieces - used) : line;
      part.lines.push(pieces);
      used += pieces.length;
      from += pieces.length;
      const section = sections.length - 1;
      for (const piece of pieces) {
        for (const mark of piece.marks) {
          for (const id of mark.findingIds) {
            if (!byFinding.has(id)) byFinding.set(id, section);
            first ??= { section, line: i + 1 };
          }
        }
      }
    } while (from < line.length);
  }
  return { sections, byFinding, first };
}
