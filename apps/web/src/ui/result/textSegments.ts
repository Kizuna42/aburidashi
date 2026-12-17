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
  for (const m of valid) {
    cuts.add(m.start);
    cuts.add(m.end);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const lines: Piece[][] = [[]];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i] ?? 0;
    const b = points[i + 1] ?? 0;
    if (b <= a) continue;
    const covering = valid.filter((m) => m.start <= a && m.end >= b);
    const ending = covering.filter((m) => m.end === b);
    const chunk = text.slice(a, b);
    const parts = chunk.split('\n');
    let offset = a;
    parts.forEach((part, j) => {
      if (j > 0) lines.push([]);
      if (part) {
        const last = j === parts.length - 1;
        lines[lines.length - 1]?.push({
          start: offset,
          end: offset + part.length,
          text: part,
          marks: covering,
          ending: last ? ending : [],
        });
      }
      offset += part.length + 1;
    });
    if (chunk.endsWith('\n') && ending.length) {
      // a mark that ends right after a newline: attach its ending to the previous non-empty piece
      for (let k = lines.length - 2; k >= 0; k--) {
        const line = lines[k] ?? [];
        const prev = line[line.length - 1];
        if (prev) {
          prev.ending = [...prev.ending, ...ending];
          break;
        }
      }
    }
  }
  return lines;
}
