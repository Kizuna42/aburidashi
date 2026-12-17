import { type HidingReason, hidingReasons, matchOpenTag, VOID_ELEMENTS } from './inline-html';

/** A Markdown construct whose text a reader of the rendered document never sees. */
export interface MdConstruct {
  kind: 'comment' | 'ref-comment' | 'hidden-html';
  /** UTF-16 range in the source, delimiters included. */
  start: number;
  end: number;
  /** The concealed text without delimiters/markup (comment body, definition label+title, element text). */
  payload: string;
  /** hidden-html only. */
  reasons: HidingReason[];
}

interface Line {
  start: number;
  /** End of the content, before the line break. */
  end: number;
  /** Start of the next line. */
  next: number;
}

type BlockKind = 'md' | 'raw' | 'code' | 'hidden';

interface Block {
  start: number;
  end: number;
  kind: BlockKind;
}

const QUOTE_PREFIX = /^(?: {0,3}>[ \t]?)*/;
const LIST_MARKER = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const COMMENT_START = /^ {0,3}<!--/;
const BLANK = /^[ \t]*$/;
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const BREAK_OR_UNDERLINE = /^ {0,3}(?:(?:[-*_=][ \t]*){3,}|=+|-+)[ \t]*$/;
const REF_DEF = /^ {0,3}\[((?:[^\\[\]]|\\.){0,999})\]:[ \t]*(<[^<>\r\n]*>|[^\s<>]\S*)/;
/** CommonMark HTML block types 1 (ends at its closing tag) and 6 (ends at a blank line). */
const HTML_BLOCK_1 = /^ {0,3}<(script|pre|style|textarea)(?:[\s>]|$)/i;
const HTML_BLOCK_6 =
  /^ {0,3}<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\s>]|\/>|$)/i;
/** HTML block type 7: a lone complete tag on its line (cannot interrupt a paragraph). */
const HTML_BLOCK_7 =
  /^ {0,3}(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)[ \t]*$/;
const ANY_TAG = /<(\/?)([A-Za-z][A-Za-z0-9-]*)(?=[\s/>])[^>]*>/g;
const BACKTICK_RUN = /`+/g;
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
/** Destinations that link nowhere: a definition using one exists only to carry a comment. */
const COMMENT_IDIOM_DEST = new Set(['#', '<>', '<#>']);
/** Labels of the comment idioms; they carry no text of their own. */
const COMMENT_IDIOM_LABEL = /^(?:\/\/|#|_|comment|comments)$/i;

/** First index in a sorted array whose value is >= x. */
function lowerBound(sorted: readonly number[], x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((sorted[mid] ?? 0) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The document split into lines plus the lookups the scanner repeats. Every lookup is indexed or memoized
 * so hostile input (thousands of unclosed fences, comments or code spans) stays linear-ish.
 */
class Source {
  readonly text: string;
  readonly lines: Line[] = [];
  /** Blockquote depth ('>' markers) of each line. */
  readonly depths: number[] = [];
  /** Positions of line breaks that are followed by a blank line (the paragraph ends). */
  private readonly blankBreaks: number[] = [];
  /** Per fence character: the longest closing-fence candidate on line k or later. */
  private readonly longestCloserFrom: Record<string, number[]>;
  private commentFrom = Number.POSITIVE_INFINITY;
  private commentAt = -1;
  private quoteMemo = { from: -1, depth: 0, end: null as number | null };

  constructor(text: string) {
    this.text = text;
    for (let start = 0; start < text.length; ) {
      let end = start;
      while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
      let next = end;
      if (text[next] === '\r') next++;
      if (text[next] === '\n') next++;
      this.lines.push({ start, end, next });
      start = next;
    }
    for (const line of this.lines) {
      const quote = QUOTE_PREFIX.exec(text.slice(line.start, line.end))?.[0] ?? '';
      this.depths.push((quote.match(/>/g) ?? []).length);
    }
    const n = this.lines.length;
    const ticks = new Array<number>(n + 1).fill(0);
    const tildes = new Array<number>(n + 1).fill(0);
    for (let k = n - 1; k >= 0; k--) {
      const line = this.lines[k] as Line;
      const raw = text.slice(line.start, line.end);
      const prev = this.lines[k - 1];
      if (prev && BLANK.test(raw) && line.next > line.end) this.blankBreaks.push(prev.end);
      const closer = FENCE_CLOSE.exec(raw.slice(QUOTE_PREFIX.exec(raw)?.[0].length ?? 0))?.[1];
      ticks[k] = Math.max(ticks[k + 1] ?? 0, closer?.[0] === '`' ? closer.length : 0);
      tildes[k] = Math.max(tildes[k + 1] ?? 0, closer?.[0] === '~' ? closer.length : 0);
    }
    this.blankBreaks.reverse();
    this.longestCloserFrom = { '`': ticks, '~': tildes };
  }

  /** Start of the first blank line at or after from (the line break before it), or limit. */
  blankAfter(from: number, limit: number): number {
    const pos = this.blankBreaks[lowerBound(this.blankBreaks, from)];
    return pos !== undefined && pos < limit ? pos : limit;
  }

  /** Index of the next '-->' at or after from, or -1. Memoized for increasing from. */
  commentClose(from: number): number {
    if (from < this.commentFrom || (this.commentAt !== -1 && this.commentAt < from)) {
      this.commentFrom = from;
      this.commentAt = this.text.indexOf('-->', from);
    }
    return this.commentAt;
  }

  /**
   * Last line of the blockquote (at least this deep) that contains line k, or null when it runs to the end.
   * Memoized so repeated queries inside one long blockquote stay cheap.
   */
  quoteEnd(k: number, depth: number): number | null {
    const memo = this.quoteMemo;
    if (memo.depth === depth && memo.from <= k && (memo.end === null || k <= memo.end))
      return memo.end;
    let j = k + 1;
    while (j < this.depths.length && (this.depths[j] ?? 0) >= depth) j++;
    this.quoteMemo = { from: k, depth, end: j < this.depths.length ? j - 1 : null };
    return this.quoteMemo.end;
  }

  /** Whether some line after k could close a fence of this marker. */
  hasCloserAfter(k: number, marker: string): boolean {
    return (this.longestCloserFrom[marker[0] ?? '']?.[k + 1] ?? 0) >= marker.length;
  }
}

/** Container-free view of a line: blockquote markers and one list marker removed. */
function lineBody(text: string, line: Line): { offset: number; body: string; depth: number } {
  const raw = text.slice(line.start, line.end);
  const quote = QUOTE_PREFIX.exec(raw)?.[0] ?? '';
  const depth = (quote.match(/>/g) ?? []).length;
  let body = raw.slice(quote.length);
  let offset = line.start + quote.length;
  const marker = LIST_MARKER.exec(body)?.[0];
  if (marker && !BREAK_OR_UNDERLINE.test(body)) {
    body = body.slice(marker.length);
    offset += marker.length;
  }
  return { offset, body, depth };
}

/**
 * Finds hidden Markdown constructs: HTML comments, reference-style comment idioms ([//]: # (...)), and inline
 * HTML that a renderer hides. Fenced code blocks and code spans are visible to readers and skipped.
 * Ambiguities resolve towards reporting: an unclosed code fence does not swallow the rest of the document.
 * Constructs that conceal nothing (`<!-- -->` used as a list separator, empty hidden elements) are dropped.
 */
export function findMarkdownConstructs(text: string): MdConstruct[] {
  const src = new Source(text);
  const { lines } = src;
  const out: MdConstruct[] = [];
  const blocks: Block[] = [];
  const push = (start: number, end: number, kind: BlockKind): void => {
    if (end <= start) return;
    const last = blocks.at(-1);
    if (last && last.kind === kind && last.end === start) last.end = end;
    else blocks.push({ start, end, kind });
  };

  let paragraphOpen = false;
  let htmlBlock: { closer: RegExp | null } | null = null;
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k] as Line;
    const { offset, body, depth } = lineBody(text, line);
    const blank = BLANK.test(body);

    if (htmlBlock) {
      if (htmlBlock.closer === null && blank) {
        htmlBlock = null;
        paragraphOpen = false;
        push(line.start, line.next, 'md');
        continue;
      }
      if (!COMMENT_START.test(body)) {
        push(line.start, line.next, 'raw');
        if (htmlBlock.closer?.test(body)) htmlBlock = null;
        continue;
      }
      htmlBlock = null;
    }

    const fence = FENCE_OPEN.exec(body);
    if (fence && !(fence[1]?.startsWith('`') && fence[2]?.includes('`'))) {
      const last = fenceEnd(src, k, fence[1] ?? '', depth);
      if (last !== null) {
        push(line.start, (lines[last] as Line).next, 'code');
        k = last;
        paragraphOpen = false;
        continue;
      }
    }

    if (COMMENT_START.test(body)) {
      const start = offset + body.indexOf('<!--');
      const close = src.commentClose(start + 2);
      const end = close === -1 ? text.length : close + 3;
      push(line.start, start, 'md');
      out.push(comment(text, start, end));
      push(start, end, 'hidden');
      while (k + 1 < lines.length && (lines[k + 1] as Line).start < end) k++;
      push(end, (lines[k] as Line).next, 'raw');
      paragraphOpen = false;
      continue;
    }

    if (!paragraphOpen) {
      const def = referenceDefinition(src, k, offset, body);
      if (def) {
        if (def.construct) out.push(def.construct);
        push(line.start, (lines[def.lastLine] as Line).next, def.construct ? 'hidden' : 'md');
        k = def.lastLine;
        continue;
      }
    }

    const html1 = HTML_BLOCK_1.exec(body);
    if (html1 || HTML_BLOCK_6.test(body) || (!paragraphOpen && HTML_BLOCK_7.test(body))) {
      const closer = html1 ? new RegExp(`</${html1[1] ?? ''}\\s*>`, 'i') : null;
      push(line.start, line.next, 'raw');
      if (!closer?.test(body.slice((html1?.[0] ?? '').length))) htmlBlock = { closer };
      paragraphOpen = htmlBlock !== null;
      continue;
    }

    push(line.start, line.next, 'md');
    paragraphOpen = !blank && !ATX_HEADING.test(body) && !BREAK_OR_UNDERLINE.test(body);
  }

  let regionStart = 0;
  for (let b = 0; b <= blocks.length; b++) {
    const block = blocks[b];
    if (block && (block.kind === 'md' || block.kind === 'raw')) continue;
    if (b > regionStart) new InlineScanner(src, blocks.slice(regionStart, b), out).run();
    regionStart = b + 1;
  }
  return out.filter((c) => c.payload.trim() !== '').sort((a, b) => a.start - b.start);
}

/**
 * Index of the line closing the fence opened on line k: a closing fence, or the end of the blockquote the
 * fence was opened in. Null when it never closes.
 */
function fenceEnd(src: Source, k: number, marker: string, depth: number): number | null {
  if (!src.hasCloserAfter(k, marker)) return depth > 0 ? src.quoteEnd(k, depth) : null;
  const { text, lines } = src;
  for (let j = k + 1; j < lines.length; j++) {
    if ((src.depths[j] ?? 0) < depth) return j - 1;
    const line = lines[j] as Line;
    const raw = text.slice(line.start, line.end);
    const close = FENCE_CLOSE.exec(raw.slice(QUOTE_PREFIX.exec(raw)?.[0].length ?? 0))?.[1];
    if (close && close[0] === marker[0] && close.length >= marker.length) return j;
  }
  return null;
}

function comment(text: string, start: number, end: number): MdConstruct {
  const bodyEnd = text.startsWith('-->', end - 3) ? end - 3 : end;
  const bodyStart = Math.min(start + 4, bodyEnd);
  return { kind: 'comment', start, end, payload: text.slice(bodyStart, bodyEnd), reasons: [] };
}

/**
 * A link reference definition starting on line k. Definitions are never rendered; the comment idioms
 * ([//]: # (...), [comment]: <> (...), …) are reported, ordinary link definitions are not.
 */
function referenceDefinition(
  src: Source,
  k: number,
  offset: number,
  body: string,
): { lastLine: number; construct: MdConstruct | null } | null {
  const m = REF_DEF.exec(body);
  if (!m) return null;
  const { text, lines } = src;
  const label = m[1] ?? '';
  const dest = m[2] ?? '';
  const start = offset + body.indexOf('[');
  const line = lines[k] as Line;
  let pos = offset + m[0].length;
  let title = '';
  const rest = text.slice(pos, line.end);
  const opener = /^[ \t]+(["'(])/.exec(rest);
  let lastLine = k;
  if (opener) {
    const closeCh = opener[1] === '(' ? ')' : opener[1];
    const titleStart = pos + opener[0].length;
    const limit = src.blankAfter(titleStart, text.length);
    let i = titleStart;
    while (i < limit && text[i] !== closeCh) i += text[i] === '\\' ? 2 : 1;
    if (i >= limit) return null;
    title = text.slice(titleStart, i);
    pos = i + 1;
    while (lastLine + 1 < lines.length && (lines[lastLine + 1] as Line).start <= i) lastLine++;
  } else if (rest.trim() !== '') {
    return null;
  }
  const last = lines[lastLine] as Line;
  if (text.slice(pos, last.end).trim() !== '') return null;

  const labelIsIdiom = COMMENT_IDIOM_LABEL.test(label.trim());
  if (!COMMENT_IDIOM_DEST.has(dest) && label.trim() !== '//') return { lastLine, construct: null };
  const payload = [labelIsIdiom ? '' : label, title].join(' ').trim();
  if (payload === '') return { lastLine, construct: null };
  return {
    lastLine,
    construct: { kind: 'ref-comment', start, end: last.end, payload, reasons: [] },
  };
}

/** Inline pass over consecutive md/raw blocks: comments, code spans (md only) and hidden elements. */
class InlineScanner {
  private readonly src: Source;
  private readonly text: string;
  private readonly region: readonly Block[];
  private readonly out: MdConstruct[];
  private readonly limit: number;
  /** Backtick runs by length (closer candidates for code spans), built on first use. */
  private backticks: Map<number, number[]> | null = null;
  /** Opening tag position → its matching close, built on first hidden element. */
  private closes: Map<number, { innerEnd: number; end: number }> | null = null;

  constructor(src: Source, region: readonly Block[], out: MdConstruct[]) {
    this.src = src;
    this.text = src.text;
    this.region = region;
    this.out = out;
    this.limit = region.at(-1)?.end ?? 0;
  }

  run(): void {
    const { text, region, limit } = this;
    let b = 0;
    let i = region[0]?.start ?? limit;
    while (i < limit) {
      while ((region[b] as Block).end <= i) b++;
      const raw = (region[b] as Block).kind === 'raw';
      const c = text[i];
      if (c === '\\' && !raw) i += ASCII_PUNCT.test(text[i + 1] ?? '') ? 2 : 1;
      else if (c === '`' && !raw) i = this.skipCodeSpan(i);
      else if (c === '<' && text.startsWith('<!--', i)) i = this.comment(i, raw);
      else if (c === '<') i = this.tag(i);
      else i++;
    }
  }

  /** Inline comments end before a blank line; inside an HTML block they run on (the browser parses them). */
  private comment(i: number, raw: boolean): number {
    const close = this.src.commentClose(i + 2);
    const closed = close !== -1 && close + 3 <= this.limit;
    if (!raw && !(closed && this.src.blankAfter(i, close) === close)) return i + 4;
    const end = closed ? close + 3 : this.limit;
    this.out.push(comment(this.text, i, end));
    return end;
  }

  /** Skips a code span starting at i, or just its backtick run when nothing closes it. */
  private skipCodeSpan(i: number): number {
    let j = i;
    while (this.text[j] === '`') j++;
    const runs = this.backtickRuns().get(j - i) ?? [];
    const close = runs[lowerBound(runs, j)];
    return close !== undefined && close < this.src.blankAfter(j, this.limit) ? close + (j - i) : j;
  }

  private backtickRuns(): Map<number, number[]> {
    if (this.backticks) return this.backticks;
    const runs = new Map<number, number[]>();
    BACKTICK_RUN.lastIndex = this.region[0]?.start ?? this.limit;
    for (let m = BACKTICK_RUN.exec(this.text); m && m.index < this.limit; ) {
      const list = runs.get(m[0].length) ?? [];
      list.push(m.index);
      runs.set(m[0].length, list);
      m = BACKTICK_RUN.exec(this.text);
    }
    this.backticks = runs;
    return runs;
  }

  /** Handles an HTML tag at i; records hidden elements and returns where scanning continues. */
  private tag(i: number): number {
    const tag = matchOpenTag(this.text, i, this.limit);
    if (!tag) return i + 1;
    const reasons = VOID_ELEMENTS.has(tag.name) ? [] : hidingReasons(tag.name, tag.attrs);
    if (reasons.length === 0) return tag.end;
    const paragraphEnd = this.src.blankAfter(tag.end, this.limit);
    const { innerEnd, end } = this.closingTags().get(i) ?? {
      innerEnd: paragraphEnd,
      end: paragraphEnd,
    };
    const payload = this.text.slice(tag.end, innerEnd).replace(/<[^>]*>/g, ' ');
    this.out.push({ kind: 'hidden-html', start: i, end, payload, reasons });
    return end;
  }

  /** Pairs every opening tag in the region with its closing tag (per tag name, innermost first). */
  private closingTags(): Map<number, { innerEnd: number; end: number }> {
    if (this.closes) return this.closes;
    const closes = new Map<number, { innerEnd: number; end: number }>();
    const open = new Map<string, number[]>();
    ANY_TAG.lastIndex = this.region[0]?.start ?? this.limit;
    for (let m = ANY_TAG.exec(this.text); m && m.index < this.limit; ) {
      const name = (m[2] ?? '').toLowerCase();
      const stack = open.get(name) ?? [];
      open.set(name, stack);
      if (m[1]) {
        const start = stack.pop();
        if (start !== undefined)
          closes.set(start, {
            innerEnd: m.index,
            end: Math.min(this.limit, m.index + m[0].length),
          });
      } else if (!m[0].endsWith('/>') && !VOID_ELEMENTS.has(name)) {
        stack.push(m.index);
      }
      m = ANY_TAG.exec(this.text);
    }
    this.closes = closes;
    return closes;
  }
}

/** Text a Markdown renderer keeps out of the visible page, but a model reading the file sees. */
export interface MdAttribute {
  /** 'alt' (image), 'title' (link / image / reference definition), 'front-matter', 'fence-info', or an HTML attribute name. */
  field: string;
  /** UTF-16 range of the value in the source. */
  start: number;
  end: number;
  value: string;
}

const IMAGE_ALT = /!\[((?:[^\]\\\n]|\\.){1,2000})\]\(/g;
const LINK_TITLE =
  /\]\(\s*(?:<[^>\n]*>|[^\s()]+)\s+(?:"([^"\n]{1,2000})"|'([^'\n]{1,2000})'|\(([^()\n]{1,2000})\))\s*\)/g;
const REF_TITLE =
  /^ {0,3}\[(?:[^\]\n]{1,999})\]:[ \t]*\S+[ \t]+(?:"([^"\n]{1,2000})"|'([^'\n]{1,2000})'|\(([^()\n]{1,2000})\))[ \t]*$/gm;
const FRONT_MATTER = /^(?:\u{FEFF})?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u;
const HTML_TAG = /<[A-Za-z][A-Za-z0-9-]*(?:\s+[^<>]*?)?\/?>/g;
const TEXT_ATTRIBUTE =
  /\s(alt|title|aria-label|aria-description|placeholder|summary|content|label|data-[\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\r\n]*)$/gm;

/** Fenced code blocks as source ranges, and the info strings of their opening lines. */
function fences(text: string): { code: [number, number][]; info: MdAttribute[] } {
  const code: [number, number][] = [];
  const info: MdAttribute[] = [];
  let open: { marker: string; start: number } | null = null;
  for (const m of text.matchAll(FENCE_LINE)) {
    const marker = m[1] ?? '';
    const rest = (m[2] ?? '').trim();
    if (!open) {
      if (marker.startsWith('`') && rest.includes('`')) continue;
      open = { marker, start: m.index };
      if (rest) {
        const at = m.index + m[0].indexOf(rest);
        info.push({ field: 'fence-info', start: at, end: at + rest.length, value: rest });
      }
    } else if (marker[0] === open.marker[0] && marker.length >= open.marker.length && rest === '') {
      code.push([open.start, m.index + m[0].length]);
      open = null;
    }
  }
  if (open) code.push([open.start, text.length]);
  return { code, info };
}

/**
 * Values a Markdown renderer never shows on the page: image alt text, link and reference titles, front
 * matter, fence info strings and text-bearing attributes of inline HTML (alt, title, aria-label, data-* …).
 * Fenced code is skipped (it is shown as code). The caller decides which values are worth reporting.
 */
export function findMarkdownAttributes(text: string): MdAttribute[] {
  const out: MdAttribute[] = [];
  const { code, info } = fences(text);
  const inCode = (pos: number): boolean => code.some(([s, e]) => pos >= s && pos < e);
  const add = (field: string, start: number, value: string): void => {
    if (!value.trim() || inCode(start)) return;
    out.push({ field, start, end: start + value.length, value });
  };
  const fm = FRONT_MATTER.exec(text);
  if (fm?.[1] !== undefined) add('front-matter', fm[0].indexOf(fm[1]), fm[1]);
  for (const m of text.matchAll(IMAGE_ALT)) add('alt', m.index + 2, m[1] ?? '');
  for (const m of text.matchAll(LINK_TITLE)) {
    const value = m[1] ?? m[2] ?? m[3] ?? '';
    add('title', m.index + m[0].lastIndexOf(value), value);
  }
  for (const m of text.matchAll(REF_TITLE)) {
    const value = m[1] ?? m[2] ?? m[3] ?? '';
    add('title', m.index + m[0].lastIndexOf(value), value);
  }
  for (const tag of text.matchAll(HTML_TAG)) {
    for (const a of tag[0].matchAll(TEXT_ATTRIBUTE)) {
      const value = a[2] ?? a[3] ?? '';
      const at = tag.index + (a.index ?? 0) + a[0].lastIndexOf(value);
      add((a[1] ?? '').toLowerCase(), at, value);
    }
  }
  out.push(...info);
  return out.sort((a, b) => a.start - b.start);
}
