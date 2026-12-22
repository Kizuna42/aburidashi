import { classify, hasRtlLetter, isBidiMark } from './chars';

const LRE = 0x202a;
const RLE = 0x202b;
const PDF = 0x202c;
const LRO = 0x202d;
const RLO = 0x202e;
const LRI = 0x2066;
const RLI = 0x2067;
const FSI = 0x2068;
const PDI = 0x2069;

export interface BidiSpan {
  /** UTF-16 range from the outermost opening control to its matching close (or the paragraph end). */
  start: number;
  end: number;
  /** Offsets of the bidi controls and marks inside the span. */
  controls: number[];
  /** Whether the controls change the order a human sees compared to the order a machine reads. */
  reorders: boolean;
}

const isOpener = (c: number): boolean =>
  (c >= LRE && c <= RLO && c !== PDF) || (c >= LRI && c <= FSI);
const isIsolate = (c: number): boolean => c >= LRI && c <= FSI;
const isBidiFormat = (cp: number): boolean => classify(cp) === 'bidi' || isBidiMark(cp);

/** Unicode bidi paragraph separators: embeddings never survive past these. */
function isParagraphBreak(c: number): boolean {
  return (
    c === 0x0a || c === 0x0d || c === 0x1c || c === 0x1d || c === 0x1e || c === 0x85 || c === 0x2029
  );
}

/** Visible (non-space, non-control) content of a span, as code points joined back into a string. */
function visibleContent(text: string, start: number, end: number): string {
  let out = '';
  for (const ch of text.slice(start, end)) {
    const cp = ch.codePointAt(0) ?? 0;
    if (!isBidiFormat(cp) && !/\s/u.test(ch)) out += ch;
  }
  return out;
}

/**
 * Groups explicit bidi controls into spans (outermost opener → matching PDF/PDI, or the paragraph end when
 * unterminated, which is the classic "Trojan Source" shape) and decides whether each span reorders text.
 *
 * Reordering heuristic (a full UBA run is not needed to tell attacks from natural use):
 * - an override (LRO/RLO) around two or more visible characters always reorders;
 * - an RTL embedding or isolate (RLE/RLI) around content without any RTL letters reorders punctuation and
 *   neutrals, and has no natural use;
 * - LRE/LRI/FSI and RTL embeddings around Hebrew/Arabic text are normal typesetting and are left alone.
 */
export function findBidiSpans(text: string): BidiSpan[] {
  const spans: BidiSpan[] = [];
  const stack: number[] = [];
  /** Isolates in the stack: without one, a PDI matches nothing and the stack need not be searched. */
  let isolates = 0;
  let open: { start: number; controls: number[]; openers: number[] } | null = null;

  const close = (end: number): void => {
    if (!open) return;
    const { start, controls, openers } = open;
    const content = visibleContent(text, start, end);
    const overrides = openers.some((c) => c === LRO || c === RLO);
    const rtlEmbedding = openers.some((c) => c === RLE || c === RLI);
    const reorders =
      [...content].length >= 2 && (overrides || (rtlEmbedding && !hasRtlLetter(content)));
    spans.push({ start, end, controls, reorders });
    open = null;
    stack.length = 0;
    isolates = 0;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (isParagraphBreak(c)) {
      close(i);
      continue;
    }
    if (isOpener(c)) {
      open ??= { start: i, controls: [], openers: [] };
      open.controls.push(i);
      open.openers.push(c);
      stack.push(c);
      if (isIsolate(c)) isolates++;
    } else if (c === PDF) {
      const top = stack.at(-1);
      if (open && top !== undefined && !isIsolate(top)) {
        stack.pop();
        open.controls.push(i);
        if (stack.length === 0) close(i + 1);
      }
    } else if (c === PDI) {
      if (open && isolates > 0) {
        // Everything opened since the last isolate closes with it.
        while (!isIsolate(stack.pop() ?? LRI));
        isolates--;
        open.controls.push(i);
        if (stack.length === 0) close(i + 1);
      }
    } else if (open && isBidiMark(c)) {
      open.controls.push(i);
    }
  }
  close(text.length);
  return spans;
}
