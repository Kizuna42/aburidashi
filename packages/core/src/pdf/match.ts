import type { TextOp } from './types';

/** Text with whitespace and invisible format characters removed and every code point NFKC-normalized. */
interface AlignText {
  text: string;
  /** For each UTF-16 unit of text: index of the source code point. */
  src: number[];
}

/** A slice of an item's text that came from one op. Code-point indices into the item string. */
export interface ItemPiece {
  op: number;
  start: number;
  end: number;
}

export interface Alignment {
  /** Per item: index (into ops) of the op holding the item's first character, or null. */
  first: (number | null)[];
  /** Per item: the ops the item was assembled from, in order. */
  pieces: ItemPiece[][];
  /** Per op: true when no item took any of its characters. */
  unmatched: boolean[];
  /**
   * Per op: the part of op.text that no item took (first to last untaken character), or '' when every
   * character was taken or the op was not matched at all.
   */
  leftover: string[];
}

/**
 * Ignored when aligning: whitespace, format characters (tag characters, zero-width, bidi controls, soft
 * hyphen…) and variation selectors. pdf.js drops many of these from text items while ops keep them.
 */
const SKIPPED = /\s|\p{Cf}|\p{Variation_Selector}/u;
/** Items shorter than this may only match close to the cursor (they are not distinctive). */
const DISTINCT_LENGTH = 8;
/** How far (in normalized characters) a short item may jump ahead of the cursor. */
const SHORT_SLACK = 64;

function alignText(s: string): AlignText {
  let text = '';
  const src: number[] = [];
  let ci = 0;
  for (const ch of s) {
    if (!SKIPPED.test(ch)) {
      const n = (ch.codePointAt(0) ?? 0) < 0x80 ? ch : ch.normalize('NFKC');
      for (let k = 0; k < n.length; k++) {
        const unit = n[k] ?? '';
        if (/\s/u.test(unit)) continue;
        text += unit;
        src.push(ci);
      }
    }
    ci++;
  }
  return { text, src };
}

/**
 * Aligns pdf.js text-content items with text-showing ops. Both come from the same content-stream walk, so
 * the items' text is (nearly) an in-order subsequence of the ops' text: pdf.js merges ops on one line into
 * one item, splits ops at large gaps, and drops glyphs outside the page. Matching runs on whitespace-free
 * NFKC text over the concatenation of all ops, from a cursor that only moves forward.
 */
export function alignItemsToOps(
  items: readonly { str: string }[],
  ops: readonly TextOp[],
): Alignment {
  const opText = ops.map((o) => alignText(o.text));
  const starts: number[] = [];
  let stream = '';
  for (const t of opText) {
    starts.push(stream.length);
    stream += t.text;
  }
  const covered = new Uint8Array(stream.length);
  const opAt = (pos: number): number => {
    let lo = 0;
    let hi = ops.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  const first: (number | null)[] = [];
  const pieces: ItemPiece[][] = [];
  let cursor = 0;
  for (const item of items) {
    const t = alignText(item.str);
    let at = t.text ? stream.indexOf(t.text, cursor) : -1;
    if (at > cursor + SHORT_SLACK && t.text.length < DISTINCT_LENGTH) at = -1;
    if (at < 0) {
      first.push(null);
      pieces.push([]);
      continue;
    }
    const own: ItemPiece[] = [];
    let k = opAt(at);
    for (let j = 0; j < t.text.length; j++) {
      const pos = at + j;
      covered[pos] = 1;
      while (k + 1 < ops.length && (starts[k + 1] ?? Infinity) <= pos) k++;
      const cp = t.src[j] ?? 0;
      const last = own[own.length - 1];
      if (last && last.op === k) last.end = Math.max(last.end, cp + 1);
      else own.push({ op: k, start: cp, end: cp + 1 });
    }
    first.push(own[0]?.op ?? null);
    pieces.push(own);
    cursor = at + t.text.length;
  }

  const unmatched: boolean[] = [];
  const leftover: string[] = [];
  ops.forEach((op, k) => {
    const s = starts[k] ?? 0;
    const src = opText[k]?.src ?? [];
    let taken = 0;
    let lo = -1;
    let hi = -1;
    for (let j = 0; j < src.length; j++) {
      if (covered[s + j]) taken++;
      else {
        const cp = src[j] ?? 0;
        if (lo < 0) lo = cp;
        hi = cp;
      }
    }
    unmatched.push(src.length > 0 && taken === 0);
    leftover.push(
      taken > 0 && lo >= 0
        ? Array.from(op.text)
            .slice(lo, hi + 1)
            .join('')
        : '',
    );
  });
  return { first, pieces, unmatched, leftover };
}
