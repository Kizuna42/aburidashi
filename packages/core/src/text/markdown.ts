import { append } from '../append';
import { replaceTags } from '../markup';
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

/** A bullet or an ordered list marker at the start of the pattern's lastIndex. */
const LIST_MARKER = /(?:[-+*]|(\d{1,9})[.)])(?=[ \t\r\n]|$)/y;
const FENCE_OPEN = /^(`{3,}|~{3,})(.*)$/;
/** A closing fence, whatever containers it sits in; the containers are checked separately. */
const FENCE_CLOSE = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/;
/** An info string that only names a language ("c++", "objective-c") has no room for an instruction. */
const LANGUAGE_NAME = /^[\w+#.-]{1,20}$/;
const COMMENT_START = /^<!--/;
const BLANK = /^[ \t]*$/;
const ATX_HEADING = /^#{1,6}(?:[ \t]|$)/;
const THEMATIC_BREAK = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const SETEXT_UNDERLINE = /^(?:=+|-+)[ \t]*$/;
const REF_DEF = /^\[((?:[^\\[\]]|\\.){0,999})\]:[ \t]*(<[^<>\r\n]*>|[^\s<>]\S*)/;
/** CommonMark HTML block types 1 (ends at its closing tag) and 6 (ends at a blank line). */
const HTML_BLOCK_1 = /^<(script|pre|style|textarea)(?:[\s>]|$)/i;
const HTML_BLOCK_6 =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\s>]|\/>|$)/i;
/** HTML block type 7: a lone complete tag on its line (cannot interrupt a paragraph). */
const HTML_BLOCK_7 =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)[ \t]*$/;
const ANY_TAG = /<(\/?)([A-Za-z][A-Za-z0-9-]*)(?=[\s/>])[^>]*>/g;
const BACKTICK_RUN = /`+/g;
/** Starts of HTML block types 3 to 5: a processing instruction, a declaration and a CDATA section. */
const HTML_BLOCK_3_TO_5 = /^<(?:\?|![A-Za-z]|!\[CDATA\[)/;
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
  /** Closing-fence candidate on each line (its run of backticks or tildes), or ''. */
  readonly closers: string[] = [];
  /** Positions of line breaks that are followed by a blank line (the paragraph ends). */
  private readonly blankBreaks: number[] = [];
  /** Per fence character: the longest closing-fence candidate on line k or later. */
  private readonly longestCloserFrom: Record<string, number[]>;
  private commentFrom = Number.POSITIVE_INFINITY;
  private commentAt = -1;
  /** Per closing character: where the last search for the end of a title began and gave up. */
  private readonly unclosedTitles = new Map<string, { from: number; limit: number }>();
  /** The text up to its last '>': a tag pattern run on it always finds the '>' it looks for. */
  readonly tagged: string;

  constructor(text: string) {
    this.text = text;
    this.tagged = text.slice(0, text.lastIndexOf('>') + 1);
    for (let start = 0; start < text.length; ) {
      let end = start;
      while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
      let next = end;
      if (text[next] === '\r') next++;
      if (text[next] === '\n') next++;
      this.lines.push({ start, end, next });
      start = next;
    }
    for (const line of this.lines)
      this.closers.push(FENCE_CLOSE.exec(text.slice(line.start, line.end))?.[1] ?? '');
    const n = this.lines.length;
    const ticks = new Array<number>(n + 1).fill(0);
    const tildes = new Array<number>(n + 1).fill(0);
    for (let k = n - 1; k >= 0; k--) {
      const line = this.lines[k] as Line;
      const raw = text.slice(line.start, line.end);
      const prev = this.lines[k - 1];
      if (prev && BLANK.test(raw) && line.next > line.end) this.blankBreaks.push(prev.end);
      const closer = this.closers[k] ?? '';
      ticks[k] = Math.max(ticks[k + 1] ?? 0, closer.startsWith('`') ? closer.length : 0);
      tildes[k] = Math.max(tildes[k + 1] ?? 0, closer.startsWith('~') ? closer.length : 0);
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
   * Index of the unescaped character that closes a title starting at from, or -1 when its paragraph has none.
   * A search that failed also answers every later one in the same paragraph.
   */
  titleClose(from: number, close: string): number {
    const limit = this.blankAfter(from, this.text.length);
    const failed = this.unclosedTitles.get(close);
    if (failed && failed.from <= from && failed.limit === limit) return -1;
    let i = from;
    while (i < limit && this.text[i] !== close) i += this.text[i] === '\\' ? 2 : 1;
    if (i < limit) return i;
    this.unclosedTitles.set(close, { from, limit });
    return -1;
  }

  /** Whether some line after k could close a fence of this marker. */
  hasCloserAfter(k: number, marker: string): boolean {
    return (this.longestCloserFrom[marker[0] ?? '']?.[k + 1] ?? 0) >= marker.length;
  }
}

/** A blockquote or list item that is open. */
interface Container {
  /** Columns from the item's own start to its content; null for a blockquote. */
  indent: number | null;
  /** A list item whose marker line had no content; a blank line right after it ends it. */
  empty: boolean;
  /** A fence opened directly in it ran to the end of the document: the shortest marker per character. */
  unclosed: Map<string, number>;
}

const container = (indent: number | null, empty = false): Container => ({
  indent,
  empty,
  unclosed: new Map(),
});

/** Nesting beyond this is read as text; it bounds the work per line. */
const MAX_CONTAINERS = 100;

/** A position in a line that counts columns, so a tab can be used up in parts. */
class Cursor {
  private col = 0;
  /** Columns of a tab before pos that are still unused. */
  private pad = 0;

  constructor(
    private readonly text: string,
    private pos: number,
    readonly end: number,
  ) {}

  /** Width of the white space ahead and the position of the first other character. */
  indent(): { width: number; at: number } {
    let at = this.pos;
    let col = this.col;
    for (; at < this.end; at++) {
      if (this.text[at] === ' ') col++;
      else if (this.text[at] === '\t') col += 4 - (col % 4);
      else break;
    }
    return { width: col - this.col + this.pad, at };
  }

  /** Uses up to n columns of white space. */
  skip(n: number): void {
    let left = n - this.pad;
    this.pad = Math.max(0, -left);
    while (left > 0 && this.pos < this.end) {
      const c = this.text[this.pos];
      if (c !== ' ' && c !== '\t') return;
      const width = c === ' ' ? 1 : 4 - (this.col % 4);
      this.pos++;
      this.col += width;
      this.pad = Math.max(0, width - left);
      left -= width;
    }
  }

  /** Moves past the white space ahead and a marker of n characters. */
  take(n: number): void {
    this.skip(this.indent().width);
    this.pos += n;
    this.col += n;
  }
}

/** What a line holds once its container markers are removed. */
interface Entered {
  /** Position of the first character that is not white space. */
  offset: number;
  body: string;
  /** Four or more columns in: indented code or paragraph text, never the start of another block. */
  indented: boolean;
  /** The line continues a paragraph of containers it does not repeat the markers of. */
  lazy: boolean;
  /** Containers were closed or opened, so a block left open on the line before has ended. */
  moved: boolean;
}

/**
 * The open blockquotes and list items (CommonMark's container blocks). A fence ends with the item it was
 * opened in, so the content column of every open item has to be known.
 */
class Containers {
  private readonly src: Source;
  private readonly root = container(null);
  private readonly open: Container[] = [];

  constructor(src: Source) {
    this.src = src;
  }

  /** How many open containers the line continues, and the position after their markers. */
  private match(line: Line): { matched: number; cursor: Cursor } {
    const { text } = this.src;
    const cursor = new Cursor(text, line.start, line.end);
    let matched = 0;
    for (const c of this.open) {
      const { width, at } = cursor.indent();
      const blank = at === line.end;
      if (c.indent === null) {
        if (blank || width > 3 || text[at] !== '>') break;
        cursor.take(1);
        cursor.skip(1);
      } else if (blank) {
        if (c.empty) break;
      } else {
        if (width < c.indent) break;
        cursor.skip(c.indent);
      }
      matched++;
    }
    return { matched, cursor };
  }

  /** Opens the containers that start on the line; returns whether there were any. */
  private start(cursor: Cursor, matched: number, paragraphOpen: boolean): boolean {
    const { text } = this.src;
    let opened = false;
    const push = (c: Container): void => {
      if (!opened) this.open.length = matched;
      opened = true;
      this.open.push(c);
    };
    while ((opened ? this.open.length : matched) < MAX_CONTAINERS) {
      const { width, at } = cursor.indent();
      if (at === cursor.end || width > 3) break;
      if (text[at] === '>') {
        cursor.take(1);
        cursor.skip(1);
        push(container(null));
        continue;
      }
      LIST_MARKER.lastIndex = at;
      const marker = LIST_MARKER.exec(text);
      if (!marker) break;
      const rest = text.slice(at, cursor.end);
      if (THEMATIC_BREAK.test(rest)) break;
      const empty = BLANK.test(rest.slice(marker[0].length));
      // Inside a paragraph "-" underlines a heading, and only a non-empty item numbered 1 starts a list.
      const inParagraph = paragraphOpen && !opened && matched === this.open.length;
      if (inParagraph && (empty || (marker[1] !== undefined && Number(marker[1]) !== 1))) break;
      cursor.take(marker[0].length);
      const gap = cursor.indent().width;
      const padding = empty || gap > 4 ? 1 : gap;
      cursor.skip(padding);
      push(container(width + marker[0].length + padding, empty));
    }
    return opened;
  }

  /**
   * Moves to the next line. `leaf` is the block left open by the line before: a paragraph (its text may go on
   * without the container markers) or raw HTML (nothing starts inside it).
   */
  enter(line: Line, leaf: 'paragraph' | 'html' | null): Entered {
    const { text } = this.src;
    const { matched, cursor } = this.match(line);
    const all = matched === this.open.length;
    const opened = !(all && leaf === 'html') && this.start(cursor, matched, leaf === 'paragraph');
    const { width, at } = cursor.indent();
    const body = text.slice(at, line.end);
    const indented = width > 3;
    const lazy =
      !all && !opened && leaf === 'paragraph' && body !== '' && (indented || !startsBlock(body));
    if (!all && !opened && !lazy) this.open.length = matched;
    if (body !== '' && !opened) for (const c of this.open) c.empty = false;
    return { offset: at, body, indented, lazy, moved: opened || !(all || lazy) };
  }

  /**
   * Index of the last line of the fence opened on line k: its closing fence, or the last line of the container
   * it was opened in. Null when it runs to the end of the document.
   */
  fenceEnd(k: number, marker: string): number | null {
    const { src, open } = this;
    const inner = open.at(-1) ?? this.root;
    const char = marker[0] ?? '';
    const closable = src.hasCloserAfter(k, marker);
    // Every line to the end of the document is in these containers, as far as an earlier fence has shown.
    const toEnd = open.length === 0 || inner.unclosed.size > 0;
    if (!closable && toEnd) return null;
    if (marker.length >= (inner.unclosed.get(char) ?? Number.POSITIVE_INFINITY)) return null;
    for (let j = k + 1; j < src.lines.length; j++) {
      const line = src.lines[j] as Line;
      const closer = src.closers[j] ?? '';
      const closes = closer[0] === char && closer.length >= marker.length;
      if (toEnd && !closes) continue;
      const { matched, cursor } = this.match(line);
      if (matched < open.length) return j - 1;
      const { width, at } = cursor.indent();
      if (closes && width <= 3 && src.text[at] === char) return j;
    }
    inner.unclosed.set(char, marker.length);
    return null;
  }
}

/** Whether a line starts a block that ends a paragraph (containers aside). */
function startsBlock(body: string): boolean {
  return (
    FENCE_OPEN.test(body) ||
    ATX_HEADING.test(body) ||
    THEMATIC_BREAK.test(body) ||
    /^<[!?]/.test(body) ||
    HTML_BLOCK_1.test(body) ||
    HTML_BLOCK_6.test(body)
  );
}

/** The block structure of a document: where Markdown applies, and what is code or already hidden. */
interface BlockScan {
  blocks: Block[];
  /** Comments and reference definitions that are blocks of their own. */
  constructs: MdConstruct[];
  /** Info strings of the opening fences. */
  info: MdAttribute[];
  /** Ascending positions where a new run of inline content starts (a paragraph, a heading …); code spans end there. */
  inlineStarts: number[];
}

function scanBlocks(src: Source): BlockScan {
  const { text, lines } = src;
  const constructs: MdConstruct[] = [];
  const info: MdAttribute[] = [];
  const blocks: Block[] = [];
  const inlineStarts: number[] = [];
  const push = (start: number, end: number, kind: BlockKind): void => {
    if (end <= start) return;
    const last = blocks.at(-1);
    if (last && last.kind === kind && last.end === start) last.end = end;
    else blocks.push({ start, end, kind });
  };

  const containers = new Containers(src);
  let paragraphOpen = false;
  let indentedCode = false;
  let htmlBlock: { closer: RegExp | null } | null = null;
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k] as Line;
    const leaf = htmlBlock ? 'html' : paragraphOpen ? 'paragraph' : null;
    const { offset, body, indented, lazy, moved } = containers.enter(line, leaf);
    const blank = body === '';
    if (moved) {
      htmlBlock = null;
      paragraphOpen = false;
    }
    const afterCode = indentedCode && !moved;
    indentedCode = indented && !blank && !paragraphOpen && !htmlBlock;
    // Only the next line of a paragraph or of indented code goes on with the inline content before it.
    if (!(paragraphOpen || (afterCode && indentedCode))) inlineStarts.push(line.start);

    if (htmlBlock) {
      if (htmlBlock.closer === null && blank) {
        htmlBlock = null;
        push(line.start, line.next, 'md');
        continue;
      }
      if (indented || !COMMENT_START.test(body)) {
        push(line.start, line.next, 'raw');
        if (htmlBlock.closer?.test(body)) htmlBlock = null;
        continue;
      }
    }

    if (indented && !blank) {
      push(line.start, line.next, 'md');
      continue;
    }

    const fence = FENCE_OPEN.exec(body);
    const marker = fence?.[1] ?? '';
    const rest = fence?.[2] ?? '';
    const opensFence = fence !== null && !(marker.startsWith('`') && rest.includes('`'));
    if (opensFence) {
      const value = rest.trim();
      if (value && !LANGUAGE_NAME.test(value)) {
        const start = offset + marker.length + rest.indexOf(value);
        info.push({ field: 'fence-info', start, end: start + value.length, value });
      }
      const last = containers.fenceEnd(k, marker);
      if (last !== null) {
        push(line.start, (lines[last] as Line).next, 'code');
        k = last;
        paragraphOpen = false;
        continue;
      }
    }

    if (COMMENT_START.test(body)) {
      const close = src.commentClose(offset + 2);
      const end = close === -1 ? text.length : close + 3;
      push(line.start, offset, 'md');
      constructs.push(comment(text, offset, end));
      push(offset, end, 'hidden');
      while (k + 1 < lines.length && (lines[k + 1] as Line).start < end)
        containers.enter(lines[++k] as Line, 'html');
      // Raw HTML around the comment goes on after it, unless a blank line inside the comment ended it.
      if (htmlBlock?.closer === null && src.blankAfter(offset, end) < end) htmlBlock = null;
      else if (htmlBlock?.closer?.test(text.slice(end, (lines[k] as Line).end))) htmlBlock = null;
      push(end, (lines[k] as Line).next, 'raw');
      paragraphOpen = false;
      continue;
    }

    if (!paragraphOpen) {
      const def = referenceDefinition(src, k, offset, body);
      if (def) {
        if (def.construct) constructs.push(def.construct);
        push(line.start, (lines[def.lastLine] as Line).next, def.construct ? 'hidden' : 'md');
        while (k < def.lastLine) containers.enter(lines[++k] as Line, 'paragraph');
        continue;
      }
    }

    const html1 = HTML_BLOCK_1.exec(body);
    if (html1 || HTML_BLOCK_6.test(body) || (!paragraphOpen && HTML_BLOCK_7.test(body))) {
      const closer = html1 ? new RegExp(`</${html1[1] ?? ''}\\s*>`, 'i') : null;
      if (paragraphOpen) inlineStarts.push(line.start);
      push(line.start, line.next, 'raw');
      if (!closer?.test(body.slice((html1?.[0] ?? '').length))) htmlBlock = { closer };
      paragraphOpen = false;
      continue;
    }

    push(line.start, line.next, 'md');
    const underline: boolean = paragraphOpen && !lazy && SETEXT_UNDERLINE.test(body);
    const single: boolean = ATX_HEADING.test(body) || (THEMATIC_BREAK.test(body) && !underline);
    if (paragraphOpen && (single || opensFence || HTML_BLOCK_3_TO_5.test(body)))
      inlineStarts.push(line.start);
    paragraphOpen = !blank && !underline && !single;
  }
  return { blocks, constructs, info, inlineStarts };
}

/**
 * Finds hidden Markdown constructs: HTML comments, reference-style comment idioms ([//]: # (...)), and inline
 * HTML that a renderer hides. Fenced code blocks and code spans are visible to readers and skipped.
 * Ambiguities resolve towards reporting: an unclosed code fence does not swallow the rest of the document.
 * Constructs that conceal nothing (`<!-- -->` used as a list separator, empty hidden elements) are dropped.
 */
export function findMarkdownConstructs(text: string): MdConstruct[] {
  const src = new Source(text);
  const { blocks, constructs: out, inlineStarts } = scanBlocks(src);

  let regionStart = 0;
  for (let b = 0; b <= blocks.length; b++) {
    const block = blocks[b];
    if (block && (block.kind === 'md' || block.kind === 'raw')) continue;
    if (b > regionStart)
      new InlineScanner(src, blocks.slice(regionStart, b), inlineStarts, out).run();
    regionStart = b + 1;
  }
  return out.filter((c) => c.payload.trim() !== '').sort((a, b) => a.start - b.start);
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
    const titleStart = pos + opener[0].length;
    const i = src.titleClose(titleStart, opener[1] === '(' ? ')' : (opener[1] ?? ''));
    if (i < 0) return null;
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
  private readonly inlineStarts: readonly number[];
  private readonly out: MdConstruct[];
  private readonly limit: number;
  /** Backtick runs by length (closer candidates for code spans), built on first use. */
  private backticks: Map<number, number[]> | null = null;
  /** Opening tag position → its matching close, built on first hidden element. */
  private closes: Map<number, { innerEnd: number; end: number }> | null = null;

  constructor(
    src: Source,
    region: readonly Block[],
    inlineStarts: readonly number[],
    out: MdConstruct[],
  ) {
    this.src = src;
    this.text = src.text;
    this.region = region;
    this.inlineStarts = inlineStarts;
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

  /** Skips a code span starting at i, or just its backtick run when nothing in the same block closes it. */
  private skipCodeSpan(i: number): number {
    let j = i;
    while (this.text[j] === '`') j++;
    const runs = this.backtickRuns().get(j - i) ?? [];
    const close = runs[lowerBound(runs, j)];
    const blockEnd = this.inlineStarts[lowerBound(this.inlineStarts, j)] ?? this.limit;
    return close !== undefined && close < Math.min(blockEnd, this.limit) ? close + (j - i) : j;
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
    const payload = replaceTags(this.text.slice(tag.end, innerEnd), /<[^>]*>/g, ' ');
    this.out.push({ kind: 'hidden-html', start: i, end, payload, reasons });
    return end;
  }

  /** Pairs every opening tag in the region with its closing tag (per tag name, innermost first). */
  private closingTags(): Map<number, { innerEnd: number; end: number }> {
    if (this.closes) return this.closes;
    const closes = new Map<number, { innerEnd: number; end: number }>();
    const open = new Map<string, number[]>();
    ANY_TAG.lastIndex = this.region[0]?.start ?? this.limit;
    for (let m = ANY_TAG.exec(this.src.tagged); m && m.index < this.limit; ) {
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
      m = ANY_TAG.exec(this.src.tagged);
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
  /\]\(\s*(?:<(?:[^<>\\\n]|\\.)*>|[^\s()]+)\s+(?:"([^"\n]{1,2000})"|'([^'\n]{1,2000})'|\(([^()\n]{1,2000})\))\s*\)/g;
const REF_TITLE =
  /^ {0,3}\[(?:[^\]\n]{1,999})\]:[ \t]*\S+[ \t]+(?:"([^"\n]{1,2000})"|'([^'\n]{1,2000})'|\(([^()\n]{1,2000})\))[ \t]*$/gm;
const FRONT_MATTER = /^(?:\u{FEFF})?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u;
const HTML_TAG = /<[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*|\/)?>/g;
const TEXT_ATTRIBUTE =
  /\s(alt|title|aria-label|aria-description|placeholder|summary|content|label|data-[\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

/**
 * Values a Markdown renderer never shows on the page: image alt text, link and reference titles, front
 * matter, fence info strings and text-bearing attributes of inline HTML (alt, title, aria-label, data-* …).
 * Fenced code is skipped (it is shown as code), by the same blocks as findMarkdownConstructs. The caller decides
 * which values are worth reporting.
 */
export function findMarkdownAttributes(text: string): MdAttribute[] {
  const out: MdAttribute[] = [];
  const { blocks, info } = scanBlocks(new Source(text));
  const code = blocks.filter((b) => b.kind === 'code');
  const starts = code.map((b) => b.start);
  const inCode = (pos: number): boolean => {
    const block = code[lowerBound(starts, pos + 1) - 1];
    return block !== undefined && pos < block.end;
  };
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
  append(out, info);
  return out.sort((a, b) => a.start - b.start);
}
