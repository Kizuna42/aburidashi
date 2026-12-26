import { appendToGroup } from '../append';
import type { Finding, Rect } from '../types';
import { scanUnicode, stripInvisible } from '../unicode';
import type { PageContext } from './runs';

export interface OpsUnicode {
  findings: Finding[];
  /** Ids of the Unicode findings that touch each op (by op index). */
  idsByOp: Map<number, string[]>;
  /**
   * Invisible characters of an op that pdf.js left out of every text item built from it. Extractors that read
   * the content stream still return them, so the AI text must contain them.
   */
  dropped: Map<number, string>;
}

/** The code points stripInvisible removes, in order (legit IVS after a Han ideograph stays visible). */
function invisibleChars(s: string): string {
  let out = '';
  let prevVisible = '';
  for (const ch of s) {
    if (stripInvisible(prevVisible + ch).length === prevVisible.length) out += ch;
    else prevVisible = ch;
  }
  return out;
}

const isInvisible = (ch: string | undefined): boolean => !!ch && stripInvisible(ch) === '';

/**
 * Unicode smuggling is scanned on the operator-list text (what content-stream extractors read) rather than on
 * pdf.js text items, which drop tag characters and zero-width runs. All ops of a page are scanned as one stream,
 * a line break between ops unless both sides of the boundary are invisible, so a payload split across ops stays
 * one finding while context stays within one op; each finding is placed on the op it starts in.
 */
export function scanOpsUnicode(
  ctx: PageContext,
  idFactory: () => string,
  rectOfOp: (k: number) => Rect | null,
  opItems: readonly number[][],
): OpsUnicode {
  const { ops, page, items } = ctx.input;
  const starts: number[] = [];
  let stream = '';
  for (const op of ops) {
    const before = Array.from(stream.slice(-2)).at(-1);
    if (stream && !(isInvisible(before) && isInvisible(Array.from(op.text.slice(0, 2))[0])))
      stream += '\n';
    starts.push(stream.length);
    stream += op.text;
  }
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

  const idsByOp = new Map<number, string[]>();
  const findings = stream ? scanUnicode(stream, { idFactory, page, part: 'body' }) : [];
  for (const f of findings) {
    const start = f.location.offset ?? 0;
    const first = opAt(start);
    const last = opAt(start + Math.max(0, (f.location.length ?? 1) - 1));
    for (let k = first; k <= last; k++) appendToGroup(idsByOp, k, f.id);
    const rect = rectOfOp(first) ?? rectOfOp(last);
    f.location = rect ? { page, rect, part: 'body' } : { page, part: 'body' };
  }

  const dropped = new Map<number, string>();
  // Many ops can share one long text item. Check that item's characters only once per page.
  const keptByItem: boolean[] = [];
  ops.forEach((op, k) => {
    const fromItems = opItems[k] ?? [];
    if (fromItems.length === 0) return;
    const inv = invisibleChars(op.text);
    if (!inv) return;
    const kept = fromItems.some((i) => {
      if (keptByItem[i] === undefined) {
        const str = items[i]?.str ?? '';
        keptByItem[i] = stripInvisible(str) !== str;
      }
      return keptByItem[i];
    });
    if (!kept) dropped.set(k, inv);
  });
  return { findings, idsByOp, dropped };
}
