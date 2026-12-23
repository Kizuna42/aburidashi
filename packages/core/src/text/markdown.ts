import { append } from '../append';
import { ElementStack, outlivesParagraph, RAW_TEXT, TABLE_PARTS } from './elements';
import {
  type HidingReason,
  hiddenByNameOnly,
  inspectElement,
  matchOpenTag,
  type OpenTag,
  type Paint,
  sameColorReasons,
  VOID_ELEMENTS,
} from './inline-html';

/** A Markdown construct whose text a reader of the rendered document never sees. */
export interface MdConstruct {
  /** 'comment' includes what HTML calls a bogus comment: <? … >, <! … > and <![CDATA[ … >. */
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
/** A piece of a reference label on one line, and the longest label CommonMark allows. */
const LABEL_PART = /(?:[^\\[\]\r\n]|\\.){0,1000}/y;
const MAX_LABEL = 999;
const DESTINATION = /[ \t]*(<[^<>\r\n]*>|[^\s<>]\S*)/y;
/** GitHub reads "[^1]: text" as a footnote, and shows the text. */
const FOOTNOTE_LABEL = /^\^\S+$/;
const FOOTNOTE_START = /^\[\^[^\]\s]+\]:[ \t]*/;
/** CommonMark HTML block types 1 (ends at its closing tag) and 6 (ends at a blank line). */
const HTML_BLOCK_1 = /^<(script|pre|style|textarea)(?:[\s>]|$)/i;
const HTML_BLOCK_6 =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\s>]|\/>|$)/i;
/** HTML block type 7: a lone complete tag on its line (cannot interrupt a paragraph). */
const HTML_BLOCK_7 =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)[ \t]*$/;
const TAG_NAME = /<(\/?)([A-Za-z][A-Za-z0-9-]*)(?=[\s/>])/y;
const CLOSING_TAG = /<\/([A-Za-z][A-Za-z0-9-]*)\s*>/y;
const RAW_TEXT_END = new RegExp(`</(${[...RAW_TEXT].join('|')})(?=[\\s/>])`, 'gi');
const MARKUP = /[\\`<]/g;
const BACKTICK_RUN = /`+/g;
/** Starts of HTML block types 3 to 5: a processing instruction, a CDATA section and a declaration. */
const HTML_BLOCK_3_TO_5 = /<(\?|!\[CDATA\[|![A-Za-z])/y;
/** What a browser reads as a comment up to the next '>' wherever it stands in HTML. */
const BOGUS_COMMENT = /<(?:[?!]|\/(?![A-Za-z>]))/y;
/** The XML declaration and the HTML doctype say nothing to a reader or a model. */
const FILE_HEADER =
  /^(?:xml(?:\s+(?:version|encoding|standalone)\s*=\s*["'][\w.:-]{1,20}["'])*|doctype\s+html)$/i;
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
  /** Per search string: every position of it, built on first use. */
  private readonly found = new Map<string, number[]>();
  /** Per line: where its content starts behind the markers of quotes and list items, filled in by scanBlocks(). */
  readonly contentStarts: number[] = [];
  /** Positions of the '>' that can end a tag, built on first use. */
  private tagEnds: number[] | null = null;
  /** Per closing character: the range the last search for the end of a title answers for, and the answer. */
  private readonly titles = new Map<string, { from: number; to: number; end: TitleEnd | null }>();
  /** Backtick runs by length (closer candidates for code spans), built on first use. */
  private backticks: Map<number, number[]> | null = null;
  /** Closing tags of the elements with raw text by name, built on first use. */
  private rawTextEnds: Map<string, number[]> | null = null;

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

  /** Index of the next occurrence of a string at or after from, or -1. */
  find(needle: string, from: number): number {
    let list = this.found.get(needle);
    if (!list) {
      list = [];
      for (let at = this.text.indexOf(needle); at !== -1; at = this.text.indexOf(needle, at + 1))
        list.push(at);
      this.found.set(needle, list);
    }
    return list[lowerBound(list, from)] ?? -1;
  }

  /** Index of the next '-->' at or after from, or -1. */
  commentClose(from: number): number {
    return this.find('-->', from);
  }

  /** Index of the next '>' at or after from that is not the marker of a quote, or -1. */
  tagEnd(from: number): number {
    if (!this.tagEnds) {
      this.tagEnds = [];
      for (const [k, line] of this.lines.entries())
        for (let i = this.contentStarts[k] ?? line.start; i < line.end; i++)
          if (this.text[i] === '>') this.tagEnds.push(i);
    }
    return this.tagEnds[lowerBound(this.tagEnds, from)] ?? -1;
  }

  /**
   * The unescaped character that closes a title starting at from on line k, or null when its paragraph has none.
   * `next` says where the text of a line goes on if it continues the paragraph. One answer serves every start before it.
   */
  titleEnd(
    k: number,
    from: number,
    close: string,
    next: (line: number) => number | null,
  ): TitleEnd | null {
    const last = this.titles.get(close);
    if (last && last.from <= from && from <= last.to) return last.end;
    let line = k;
    let at: number | null = from;
    let to = from;
    let end: TitleEnd | null = null;
    while (at !== null && !end) {
      to = (this.lines[line] as Line).end;
      while (at < to && this.text[at] !== close) at += this.text[at] === '\\' ? 2 : 1;
      if (at < to) end = { at, line };
      else at = next(++line);
    }
    this.titles.set(close, { from, to: end?.at ?? to, end });
    return end;
  }

  /** End of the code span that the backticks at i open, or of the backticks when none closes it before limit. */
  codeSpanEnd(i: number, limit: number): number {
    if (!this.backticks) {
      this.backticks = new Map();
      for (const { 0: run, index } of this.text.matchAll(BACKTICK_RUN)) {
        const list = this.backticks.get(run.length) ?? [];
        list.push(index);
        this.backticks.set(run.length, list);
      }
    }
    let j = i;
    while (this.text[j] === '`') j++;
    const runs = this.backticks.get(j - i) ?? [];
    const close = runs[lowerBound(runs, j)];
    return close !== undefined && close < limit ? close + (j - i) : j;
  }

  /** Start of the closing tag of an element with raw text that opens before from, or -1. */
  rawTextEnd(name: string, from: number): number {
    if (!this.rawTextEnds) {
      this.rawTextEnds = new Map();
      for (const { 1: tag = '', index } of this.text.matchAll(RAW_TEXT_END)) {
        const list = this.rawTextEnds.get(tag.toLowerCase()) ?? [];
        list.push(index);
        this.rawTextEnds.set(tag.toLowerCase(), list);
      }
    }
    const list = this.rawTextEnds.get(name) ?? [];
    return list[lowerBound(list, from)] ?? -1;
  }

  /** Whether some line after k could close a fence of this marker. */
  hasCloserAfter(k: number, marker: string): boolean {
    return (this.longestCloserFrom[marker[0] ?? '']?.[k + 1] ?? 0) >= marker.length;
  }
}

/** The closing character of a title and the line it is on. */
interface TitleEnd {
  at: number;
  line: number;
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
  /** Columns of white space before it. */
  width: number;
  /** Four or more columns in: indented code or paragraph text, never the start of another block. */
  indented: boolean;
  /** The line continues a paragraph of containers it does not repeat the markers of. */
  lazy: boolean;
  /** Containers were closed or opened, so a block left open on the line before has ended. */
  moved: boolean;
  /** How many of the containers of the line before are still open. */
  kept: number;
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
    const moved = opened || !(all || lazy);
    return { offset: at, body, width, indented, lazy, moved, kept: matched };
  }

  /** The open containers, outermost first: '>' for a quote and '-' for a list item. */
  get kinds(): string {
    return this.open.map((c) => (c.indent === null ? '>' : '-')).join('');
  }

  /** Whether the line is still inside every open container. */
  holds(line: Line): boolean {
    return this.match(line).matched === this.open.length;
  }

  /** Where the text of line k goes on if it continues the paragraph on the line before, else null. */
  continuation(k: number): number | null {
    const line = this.src.lines[k];
    if (!line) return null;
    const { width, at } = this.match(line).cursor.indent();
    if (at === line.end) return null;
    if (width > 3) return at;
    LIST_MARKER.lastIndex = at;
    const marker = LIST_MARKER.exec(this.src.text);
    if (marker && (marker[1] === undefined || Number(marker[1]) === 1)) return null;
    return this.src.text[at] === '>' || startsBlock(this.src.text.slice(at, line.end)) ? null : at;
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

/** The column where the content of a line starts, behind the list markers at a position that is `column` columns in. */
function contentColumn(text: string, at: number, column: number): number {
  let pos = at;
  let col = column;
  for (;;) {
    LIST_MARKER.lastIndex = pos;
    const marker = LIST_MARKER.exec(text)?.[0].length;
    if (!marker) return col;
    pos += marker;
    let gap = 0;
    for (; text[pos] === ' ' || text[pos] === '\t'; pos++) gap += text[pos] === ' ' ? 1 : 4;
    col += marker + (gap > 4 ? 1 : Math.max(gap, 1));
    if (gap > 4) return col;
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
  /** Start → end of the bogus comments (<? … >, <! … >) that are blocks of their own. */
  commentEnds: ReadonlyMap<number, number>;
  /** Start → comments in the form of a reference definition over several lines. */
  refComments: ReadonlyMap<number, MdConstruct>;
  /** Info strings of the opening fences. */
  info: MdAttribute[];
  /** Link reference definitions that are no comment idiom. */
  definitions: Definition[];
  /** Lines of indented code, which is shown as it is written, and where they start. */
  indentedCode: Block[];
  codeStarts: number[];
  /** Lines on which quotes or list items end or start: how many stay open, and which are open then (Containers.kinds). */
  moves: { at: number; keep: number; containers: string }[];
  /** Ascending positions of the lines that start a paragraph, a heading or code; each ends an open <p>. */
  textStarts: number[];
  /** Ascending positions where a new run of inline content starts (a paragraph, a heading …); code spans end there. */
  inlineStarts: number[];
}

function scanBlocks(src: Source): BlockScan {
  const { text, lines } = src;
  const constructs: MdConstruct[] = [];
  const commentEnds = new Map<number, number>();
  const refComments = new Map<number, MdConstruct>();
  const info: MdAttribute[] = [];
  const definitions: Definition[] = [];
  const blocks: Block[] = [];
  const codeLines: Block[] = [];
  const inlineStarts: number[] = [];
  const moves: BlockScan['moves'] = [];
  const textStarts: number[] = [];
  const push = (start: number, end: number, kind: BlockKind, list = blocks): void => {
    if (end <= start) return;
    const last = list.at(-1);
    if (last && last.kind === kind && last.end === start) last.end = end;
    else list.push({ start, end, kind });
  };

  const containers = new Containers(src);
  const enter = (k: number, leaf: 'paragraph' | 'html' | null): Entered => {
    const line = lines[k] as Line;
    const entered = containers.enter(line, leaf);
    src.contentStarts[k] = entered.offset;
    if (entered.moved)
      moves.push({ at: line.start, keep: entered.kept, containers: containers.kinds });
    return entered;
  };
  let paragraphOpen = false;
  /** The line before ends a definition: its paragraph is still open, but holds no text yet. */
  let afterDefinition = false;
  let indentedCode = false;
  /** Where indented code starts. A footnote goes on in lines indented by four columns, so in one it is further in. */
  let codeColumn = 4;
  let htmlBlock: { closer: RegExp | null } | null = null;
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k] as Line;
    const leaf = htmlBlock ? 'html' : paragraphOpen || afterDefinition ? 'paragraph' : null;
    const { offset, body, width, indented, lazy, moved } = enter(k, leaf);
    const blank = body === '';
    const followsDefinition = afterDefinition && !moved && !blank;
    afterDefinition = false;
    const readDefinition = (): boolean => {
      const def = body.startsWith('[') ? referenceDefinition(src, containers, k, offset) : null;
      if (!def) return false;
      // Over several lines it is left to the inline pass, like a bogus comment below.
      const whole = def.construct !== null && def.lastLine === k;
      if (!def.construct) definitions.push(def);
      else if (whole) constructs.push(def.construct);
      else refComments.set(offset, def.construct);
      push(line.start, (lines[def.lastLine] as Line).next, whole ? 'hidden' : 'md');
      while (k < def.lastLine) enter(++k, 'paragraph');
      afterDefinition = true;
      return true;
    };
    if (moved) {
      htmlBlock = null;
      paragraphOpen = false;
    }
    const afterCode = indentedCode && !moved;
    if (moved || (!blank && !indented && (leaf !== 'paragraph' || startsBlock(body))))
      codeColumn = 4;
    const footnote = indented ? null : FOOTNOTE_START.exec(body);
    if (footnote) codeColumn = contentColumn(text, offset + footnote[0].length, 4) + 4;
    indentedCode =
      width >= codeColumn && !blank && !paragraphOpen && !htmlBlock && !followsDefinition;
    const inFootnote = indented && !blank && codeColumn > 4 && !indentedCode;
    if (inFootnote && width < codeColumn) {
      const column = contentColumn(text, offset, width);
      // Text further out than the last list item belongs to what is around that.
      if (column > width || (leaf === null && width < codeColumn - 4)) codeColumn = column + 4;
    }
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
      if (followsDefinition && readDefinition()) continue;
      push(line.start, line.next, 'md');
      if (indentedCode) push(line.start, line.next, 'code', codeLines);
      if (!paragraphOpen) textStarts.push(line.start);
      // In a footnote it may be any block, so what comes next is read as if no paragraph were open.
      if (inFootnote) afterDefinition = !paragraphOpen;
      else if (followsDefinition) paragraphOpen = true;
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
      textStarts.push(line.start);
      if (last !== null) {
        if (paragraphOpen) inlineStarts.push(line.start);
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
      while (k + 1 < lines.length && (lines[k + 1] as Line).start < end) enter(++k, 'html');
      // Raw HTML around the comment goes on after it, unless a blank line inside the comment ended it.
      if (htmlBlock?.closer === null && src.blankAfter(offset, end) < end) htmlBlock = null;
      else if (htmlBlock?.closer?.test(text.slice(end, (lines[k] as Line).end))) htmlBlock = null;
      push(end, (lines[k] as Line).next, 'raw');
      paragraphOpen = false;
      continue;
    }

    HTML_BLOCK_3_TO_5.lastIndex = offset;
    const opener = HTML_BLOCK_3_TO_5.exec(text)?.[1];
    if (opener !== undefined) {
      // The browser ends the comment at the first '>', Markdown the block after the line with the closing marker.
      let end = text.length;
      let cut = false;
      for (let from = offset + 2; ; ) {
        const close = text.slice(from, (lines[k] as Line).end).indexOf('>');
        const next = lines[k + 1];
        if (close === -1 && !next) break;
        cut = close === -1 && !containers.holds(next as Line);
        if (close !== -1 || cut) {
          end = cut ? (next as Line).start : from + close + 1;
          break;
        }
        from = enter(++k, 'html').offset;
      }
      // It is left to the inline pass, so that it does not cut a hidden element around it in two.
      if (paragraphOpen) inlineStarts.push(line.start);
      push(line.start, offset, 'md');
      commentEnds.set(offset, end);
      const { end: lineEnd, next } = lines[k] as Line;
      push(offset, next, 'raw');
      const closer = opener === '?' ? /\?>/ : opener === '![CDATA[' ? /\]\]>/ : null;
      const closed = cut || closer === null || closer.test(text.slice(end - 3, lineEnd));
      htmlBlock = closed ? null : { closer };
      paragraphOpen = false;
      continue;
    }

    if (!paragraphOpen && readDefinition()) continue;

    const html1 = HTML_BLOCK_1.exec(body);
    if (
      html1 ||
      HTML_BLOCK_6.test(body) ||
      (!paragraphOpen && !followsDefinition && HTML_BLOCK_7.test(body))
    ) {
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
    if (paragraphOpen && (single || opensFence)) inlineStarts.push(line.start);
    if (!blank && (single || !paragraphOpen)) textStarts.push(line.start);
    paragraphOpen = !blank && !underline && !single;
  }
  const codeStarts = codeLines.map((b) => b.start);
  return {
    blocks,
    constructs,
    commentEnds,
    refComments,
    info,
    definitions,
    indentedCode: codeLines,
    codeStarts,
    moves,
    textStarts,
    inlineStarts,
  };
}

/**
 * Finds hidden Markdown constructs: HTML comments (with <? … >, <! … > and CDATA, which browsers read as comments),
 * reference-style comment idioms ([//]: # (...)), and inline HTML that a renderer hides. Fenced code blocks and code spans are visible to readers and skipped.
 * Ambiguities resolve towards reporting: an unclosed code fence does not swallow the rest of the document.
 * Constructs that conceal nothing (`<!-- -->` used as a list separator, empty hidden elements) are dropped.
 */
export function findMarkdownConstructs(text: string): MdConstruct[] {
  const src = new Source(text);
  const scan = scanBlocks(src);
  const { blocks, constructs: out } = scan;
  const elements = new OpenElements(src, scan);

  let regionStart = 0;
  for (let b = 0; b <= blocks.length; b++) {
    const block = blocks[b];
    if (block && (block.kind === 'md' || block.kind === 'raw')) continue;
    if (b > regionStart) new InlineScanner(src, blocks.slice(regionStart, b), scan, elements).run();
    regionStart = b + 1;
  }
  return out.filter((c) => c.payload.trim() !== '').sort((a, b) => a.start - b.start);
}

function comment(text: string, start: number, end: number): MdConstruct {
  const bodyEnd = text.startsWith('-->', end - 3) ? end - 3 : end;
  const bodyStart = Math.min(start + 4, bodyEnd);
  return { kind: 'comment', start, end, payload: text.slice(bodyStart, bodyEnd), reasons: [] };
}

/** The text without the quote markers and the indentation at the start of its later lines. */
function unquote(text: string): string {
  return text.replace(/[\r\n][ \t>]+/g, '\n');
}

function bogusComment(text: string, start: number, end: number): MdConstruct {
  const body = unquote(text.slice(start, end))
    .replace(/^<(?:\?|!\[CDATA\[|!|\/)/i, '')
    .replace(/(?:\?|\]\])?>$/, '')
    .trim();
  const payload = FILE_HEADER.test(body) ? '' : body;
  return { kind: 'comment', start, end, payload, reasons: [] };
}

interface Definition {
  start: number;
  lastLine: number;
  /** The comment, when the definition is one of the idioms for it. */
  construct: MdConstruct | null;
  label: MdAttribute;
  title: MdAttribute | null;
}

/**
 * A link reference definition starting on line k; its label, destination and title may each be on a line of their own.
 * Definitions are never rendered; the comment idioms ([//]: # (...), [comment]: <> (...), …) are reported as such.
 */
function referenceDefinition(
  src: Source,
  containers: Containers,
  k: number,
  start: number,
): Definition | null {
  const { text, lines } = src;
  let at = k;
  let pos = start + 1;
  const lineEnd = (): number => (lines[at] as Line).end;
  const nextLine = (): boolean => {
    const next = containers.continuation(at + 1);
    if (next === null) return false;
    at++;
    pos = next;
    return true;
  };

  let label = '';
  for (;;) {
    LABEL_PART.lastIndex = pos;
    const part = LABEL_PART.exec(text)?.[0] ?? '';
    label += part;
    pos += part.length;
    if (label.length > MAX_LABEL) return null;
    if (text[pos] === ']') break;
    // A backslash before the line break stays in the label.
    if (text[pos] === '\\' && pos + 1 === lineEnd()) pos++;
    if (pos < lineEnd() || !nextLine()) return null;
    label += '\n';
  }
  const labelEnd = pos;
  if (text[labelEnd + 1] !== ':' || label.trim() === '') return null;

  pos += 2;
  if (BLANK.test(text.slice(pos, lineEnd())) && !nextLine()) return null;
  DESTINATION.lastIndex = pos;
  const destination = DESTINATION.exec(text);
  if (!destination) return null;
  const dest = destination[1] ?? '';
  pos += destination[0].length;

  /** The title that opens at pos and ends its line; moves to the last line of it. */
  const readTitle = (): MdAttribute | null => {
    const from = pos + 1;
    const open = text[pos] ?? '';
    const next = (line: number): number | null => containers.continuation(line);
    const close = src.titleEnd(at, from, open === '(' ? ')' : open, next);
    if (!close || !BLANK.test(text.slice(close.at + 1, (lines[close.line] as Line).end)))
      return null;
    at = close.line;
    return {
      field: 'title',
      start: from,
      end: close.at,
      value: unquote(text.slice(from, close.at)),
    };
  };
  let title: MdAttribute | null = null;
  const rest = text.slice(pos, lineEnd());
  const gap = /^[ \t]+(?=["'(])/.exec(rest);
  if (gap) {
    pos += gap[0].length;
    title = readTitle();
    if (!title) return null;
  } else if (!BLANK.test(rest)) {
    return null;
  } else if (!FOOTNOTE_LABEL.test(label)) {
    // What follows on the next line belongs to the definition only when it is a whole title.
    const line = at;
    if (nextLine() && /["'(]/.test(text[pos] ?? '')) title = readTitle();
    if (!title) at = line;
  }

  const definition: Definition = {
    start,
    lastLine: at,
    construct: null,
    label: { field: 'ref-label', start: start + 1, end: labelEnd, value: label },
    title,
  };
  if (!COMMENT_IDIOM_DEST.has(dest) && label.trim() !== '//') return definition;
  const labelIsIdiom = COMMENT_IDIOM_LABEL.test(label.trim());
  const payload = [labelIsIdiom ? '' : label, title?.value ?? ''].join(' ').trim();
  if (payload !== '')
    definition.construct = { kind: 'ref-comment', start, end: lineEnd(), payload, reasons: [] };
  return definition;
}

/** Elements that are open where the scan is, with the colours that text in them has. Positions must not decrease. */
class OpenElements {
  private readonly stack = new ElementStack<{ paint: Paint; until: number }>();
  private move = 0;
  private textStart = 0;

  constructor(
    private readonly src: Source,
    private readonly scan: BlockScan,
  ) {}

  /** The colours of the text around. */
  get paint(): Paint {
    return this.stack.top?.paint ?? {};
  }

  /** Goes on to a position, past the Markdown blocks that end or start before it. */
  moveTo(pos: number): void {
    const { moves, textStarts } = this.scan;
    for (;;) {
      const move = moves[this.move];
      const start = textStarts[this.textStart] ?? Number.POSITIVE_INFINITY;
      if (move && move.at <= pos && move.at <= start) {
        this.move++;
        this.expire(move.at);
        if (move.containers.length > move.keep) this.stack.start('p', move.at);
        const data = () => ({ paint: this.paint, until: Number.POSITIVE_INFINITY });
        this.stack.setContainers(move.keep, move.containers, move.at, data);
      } else if (start <= pos) {
        this.textStart++;
        this.stack.start('p', start);
      } else break;
    }
    this.expire(pos);
  }

  private expire(pos: number): void {
    while ((this.stack.top?.until ?? Number.POSITIVE_INFINITY) <= pos) this.stack.pop(pos);
  }

  /** Ends what the start tag of an element ends. */
  start(name: string, at: number): void {
    this.stack.start(name, at);
  }

  push(name: string, paint: Paint, until: number): void {
    this.stack.push(name, { paint, until });
  }

  /** An inline element ends with its paragraph; a block stays open until something ends it. */
  enter(tag: OpenTag, paint: Paint): void {
    const block = HTML_BLOCK_6.test(`<${tag.name}>`) || tag.name === 'pre';
    const until = block
      ? Number.POSITIVE_INFINITY
      : this.src.blankAfter(tag.end, this.src.text.length);
    this.push(tag.name, paint, until);
  }

  close(name: string, at: number): void {
    this.stack.end(name, at, at);
  }
}

/** An element inside one with unreadable colours whose own colours can be read. */
interface VisiblePart {
  start: number;
  end: number;
  /** The colours around it. */
  paint: Paint;
}

/** Inline pass over consecutive md/raw blocks: comments, code spans (md only) and hidden elements. */
class InlineScanner {
  private readonly src: Source;
  private readonly text: string;
  private readonly region: readonly Block[];
  private readonly scan: BlockScan;
  private readonly out: MdConstruct[];
  private readonly elements: OpenElements;
  private readonly limit: number;
  /** Text that is reported already: at `at` the scan goes on at `to`, inside `part` if there is one. Next one last. */
  private readonly jumps: { at: number; to: number; part?: VisiblePart }[] = [];
  /** A hidden element that nothing ends was found: it may hide the code after it too. */
  private unclosed = false;
  /** The last answer of textAfter(). */
  private lastText = { from: 0, at: -1 };
  /** Opening tag position → where its content and the element end, built on first hidden element. */
  private closes: Map<number, { innerEnd: number; end: number }> | null = null;
  /** The elements that are hidden whatever is around them, in source order; built with `closes`. */
  private readonly hiding: { start: number; end: number; next: number }[] = [];
  /** The elements that hide all that follows if nothing ends them; filled in with `closes`. */
  private readonly lasting: number[] = [];
  /** Open table parts outside a table by name. A browser drops such tags, so they end nothing and hold nothing open. */
  private readonly looseParts = new Map<string, number[]>();

  constructor(src: Source, region: readonly Block[], scan: BlockScan, elements: OpenElements) {
    this.src = src;
    this.text = src.text;
    this.region = region;
    this.scan = scan;
    this.out = scan.constructs;
    this.elements = elements;
    this.limit = region.at(-1)?.end ?? 0;
  }

  run(): void {
    const { text, region, limit } = this;
    let b = 0;
    let i = region[0]?.start ?? limit;
    while (i < limit) {
      const jump = this.jumps.at(-1);
      if (jump && i >= jump.at) {
        this.jumps.pop();
        i = Math.max(i, jump.to);
        if (jump.part) {
          this.elements.moveTo(i);
          this.elements.push('', jump.part.paint, jump.part.end);
        }
        continue;
      }
      while ((region[b] as Block).end <= i) b++;
      const raw = (region[b] as Block).kind === 'raw';
      const c = text[i];
      if (c === '\\' && !raw) i += ASCII_PUNCT.test(text[i + 1] ?? '') ? 2 : 1;
      else if (c === '`' && !raw) i = this.skipCodeSpan(i);
      else if (c === '[') {
        const refComment = this.scan.refComments.get(i);
        if (refComment) this.out.push(refComment);
        i = refComment?.end ?? i + 1;
      } else if (c === '<') {
        const end = this.commentEnd(i, raw);
        if (end !== null) this.out.push(this.commentAt(i, end));
        i = end ?? this.tag(i);
      } else i++;
    }
  }

  /**
   * End of the comment that starts at i, or null when there is none. Inside an HTML block it runs on until it is closed
   * (the browser parses it). In a paragraph it counts only when its closing marker is there; otherwise the text is shown.
   */
  private commentEnd(i: number, raw: boolean): number | null {
    const { src, text, limit } = this;
    const blockEnd = this.scan.commentEnds.get(i);
    if (blockEnd !== undefined) return Math.min(blockEnd, limit);
    const closes = (closer: string): boolean => {
      const close = src.find(closer, i + 2);
      return close !== -1 && close + closer.length <= limit && src.blankAfter(i, close) === close;
    };
    if (text.startsWith('<!--', i)) {
      if (!raw && !closes('-->')) return null;
      const close = src.commentClose(i + 2);
      return close === -1 ? limit : Math.min(close + 3, limit);
    }
    const pattern = raw ? BOGUS_COMMENT : HTML_BLOCK_3_TO_5;
    pattern.lastIndex = i;
    const m = pattern.exec(text);
    if (!m) return null;
    if (!raw) {
      const closer = m[1] === '?' ? '?>' : m[1] === '![CDATA[' ? ']]>' : '>';
      if (!closes(closer) || this.inIndentedCode(i)) return null;
    }
    const close = src.tagEnd(i + 2);
    return close === -1 ? limit : Math.min(close + 1, limit);
  }

  private commentAt(start: number, end: number): MdConstruct {
    const read = this.text.startsWith('<!--', start) ? comment : bogusComment;
    return read(this.text, start, end);
  }

  private inIndentedCode(i: number): boolean {
    const block = this.scan.indentedCode[lowerBound(this.scan.codeStarts, i + 1) - 1];
    return block !== undefined && i < block.end;
  }

  /** Skips a code span starting at i, or just its backtick run when nothing in the same block closes it. */
  private skipCodeSpan(i: number): number {
    const { inlineStarts } = this.scan;
    const blockEnd = inlineStarts[lowerBound(inlineStarts, i + 1)] ?? this.limit;
    return this.src.codeSpanEnd(i, Math.min(blockEnd, this.limit));
  }

  /** Handles an HTML tag at i; records hidden elements and returns where scanning continues. */
  private tag(i: number): number {
    const { elements } = this;
    const tag = matchOpenTag(this.text, i, this.limit);
    if (this.inIndentedCode(i) && !this.unclosed) return tag?.end ?? i + 1;
    if (!tag) {
      TAG_NAME.lastIndex = i;
      const m = TAG_NAME.exec(this.text);
      if (m?.[1]) {
        elements.moveTo(i);
        elements.close((m[2] ?? '').toLowerCase(), i);
      }
      return i + 1;
    }
    elements.moveTo(i);
    elements.start(tag.name, i);
    if (VOID_ELEMENTS.has(tag.name)) return tag.end;
    const { reasons, colorReasons, paint } = inspectElement(tag.name, tag.attrs, elements.paint);
    if (reasons.length > 0) {
      const { innerEnd, end } = this.contentEnd(i, tag);
      return this.hidden(i, innerEnd, end, [...reasons, ...colorReasons]);
    }
    if (colorReasons.length > 0) {
      this.sameColor(i, tag, paint, colorReasons);
      return i;
    }
    if (!tag.selfClosing && !RAW_TEXT.has(tag.name)) elements.enter(tag, paint);
    return tag.end;
  }

  /** End of the readable part of a hidden element that the scan is in, or of the region. */
  private partEnd(): number {
    return Math.min(this.limit, this.jumps.at(-1)?.at ?? this.limit);
  }

  /** Where the content of an element ends and where the element does, at most the end of the readable part it is in. */
  private contentEnd(i: number, tag: OpenTag): { innerEnd: number; end: number } {
    const limit = this.partEnd();
    const paragraphEnd = this.src.blankAfter(tag.end, limit);
    const close = this.closingTags().get(i);
    const { innerEnd, end } = close ?? { innerEnd: paragraphEnd, end: paragraphEnd };
    if (!close || close.end === this.limit) this.unclosed = true;
    const reach = this.reach(i, end);
    return {
      innerEnd: Math.min(reach > end ? reach : innerEnd, limit),
      end: Math.min(reach, limit),
    };
  }

  /** `end`, or where the last hidden element ends that starts between i and there: its text is not shown either. */
  private reach(i: number, end: number): number {
    this.closingTags();
    const { hiding } = this;
    let lo = 0;
    let hi = hiding.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((hiding[mid]?.start ?? 0) <= i) lo = mid + 1;
      else hi = mid;
    }
    let to = end;
    for (let h = hiding[lo]; h && h.start < to; h = hiding[h.next]) to = Math.max(to, h.end);
    return to;
  }

  /**
   * Records text that is not shown. Comments and attributes in it are judged with it, because the scan does not
   * look into it again. Where nothing but comments is in it, they are what they would be anywhere else.
   * Returns the end, which is later than `end` when a comment in an element without a closing tag runs over it.
   */
  private hidden(start: number, innerEnd: number, end: number, reasons: HidingReason[]): number {
    const { text, values, comments } = this.content(start, innerEnd);
    const to = Math.max(end, comments.at(-1)?.end ?? 0);
    // An attribute is reported on its own, but not when its value looks like markup.
    if (text.trim() === '' && !values.some((value) => /[<>]/.test(value))) {
      append(this.out, comments);
      return to;
    }
    const payload = [text, ...values, ...comments.map((c) => c.payload)]
      .filter((part) => part.trim() !== '')
      .join('\n');
    this.out.push({ kind: 'hidden-html', start, end: to, payload, reasons });
    return to;
  }

  /** The text of a range without its markup, the attributes that hold text, and the comments. */
  private content(
    from: number,
    to: number,
  ): { text: string; values: string[]; comments: MdConstruct[] } {
    const values: string[] = [];
    const comments: MdConstruct[] = [];
    const limit = this.partEnd();
    let text = '';
    for (let i = from; i < to; ) {
      const next = this.text.indexOf('<', i);
      const at = next === -1 || next > to ? to : next;
      text += this.text.slice(i, at);
      if (at === to) break;
      i = at;
      const commentEnd = this.commentEnd(i, this.isRaw(i));
      const tag = commentEnd === null ? matchOpenTag(this.text, i, to) : null;
      TAG_NAME.lastIndex = i;
      if (commentEnd !== null) {
        const end = Math.min(commentEnd, limit);
        comments.push(this.commentAt(i, end));
        i = end;
      } else if (tag) {
        for (const [name, value] of tag.attrs)
          if (TEXT_ATTRIBUTE_NAME.test(name)) values.push(value);
        i = tag.end;
      } else {
        const close = TAG_NAME.test(this.text) ? this.src.find('>', i) : -1;
        if (close === -1 || close >= to) {
          text += '<';
          i++;
          continue;
        }
        // A start tag with an error in it, or cut off by the end of the range, may hold words.
        if (this.text[i + 1] !== '/') values.push(this.text.slice(i + 1, close));
        i = close + 1;
      }
      text += ' ';
    }
    return { text, values, comments };
  }

  /** Whether HTML rules apply at a position of the region, not those of a Markdown paragraph. */
  private isRaw(i: number): boolean {
    let lo = 0;
    let hi = this.region.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.region[mid] as Block).end <= i) lo = mid + 1;
      else hi = mid;
    }
    return this.region[lo]?.kind === 'raw';
  }

  /**
   * Records an element whose text has the colour of its background, without the parts of it that set colours of their
   * own and can be read. The scan then goes on inside those parts only.
   */
  private sameColor(i: number, tag: OpenTag, paint: Paint, reasons: HidingReason[]): void {
    const { innerEnd, end } = this.contentEnd(i, tag);
    const jumps: typeof this.jumps = [];
    let start = i;
    for (const part of this.visibleParts(tag.end, innerEnd, paint)) {
      this.hidden(start, part.start, part.start, reasons);
      jumps.push({ at: start, to: part.start, part });
      start = part.end;
    }
    jumps.push({ at: start, to: this.hidden(start, innerEnd, end, reasons) });
    append(this.jumps, jumps.reverse());
  }

  private visibleParts(from: number, to: number, paint: Paint): VisiblePart[] {
    const parts: VisiblePart[] = [];
    const around = [{ until: Number.POSITIVE_INFINITY, paint }];
    for (let i = this.text.indexOf('<', from); i !== -1 && i < to; i = this.text.indexOf('<', i)) {
      const commentEnd = this.commentEnd(i, this.isRaw(i));
      if (commentEnd !== null) {
        i = commentEnd;
        continue;
      }
      const tag = matchOpenTag(this.text, i, to);
      if (!tag || VOID_ELEMENTS.has(tag.name)) {
        i = tag?.end ?? i + 1;
        continue;
      }
      const close = this.closingTags().get(i);
      while ((around.at(-1)?.until ?? to) <= i) around.pop();
      const outer = around.at(-1)?.paint ?? paint;
      const inner = inspectElement(tag.name, tag.attrs, outer);
      if (inner.reasons.length > 0) {
        // Colours do not matter in it.
        i = close?.end ?? this.src.blankAfter(tag.end, to);
        continue;
      }
      if (!close) {
        i = tag.end;
        continue;
      }
      if (sameColorReasons(inner.paint).length === 0 && this.textAfter(tag.end) < close.innerEnd) {
        const end = Math.min(this.reach(i, close.end), to);
        parts.push({ start: i, end, paint: outer });
        i = end;
      } else {
        around.push({ until: close.end, paint: inner.paint });
        i = tag.end;
      }
    }
    return parts;
  }

  /** Index of the first character at or after a tag's end that is neither white space nor part of a tag. */
  private textAfter(from: number): number {
    if (from >= this.lastText.from && from <= this.lastText.at) return this.lastText.at;
    let at = from;
    for (;;) {
      while (at < this.limit && /\s/.test(this.text[at] ?? '')) at++;
      const end = this.text[at] === '<' ? this.src.find('>', at) : -1;
      if (end === -1) break;
      at = end + 1;
    }
    this.lastText = { from, at };
    return at;
  }

  /** Finds the end of every element that starts in the region, by the rules of ElementStack. */
  private closingTags(): Map<number, { innerEnd: number; end: number }> {
    if (this.closes) return this.closes;
    const { text, region, limit } = this;
    const { moves } = this.scan;
    const closes = new Map<number, { innerEnd: number; end: number }>();
    this.closes = closes;
    const stack = new ElementStack<{ start: number; until: number }>((tag, innerEnd, end) => {
      // A paragraph without a closing tag does not reach over a blank line.
      const until = innerEnd === end ? tag.until : end;
      closes.set(tag.start, { innerEnd: Math.min(innerEnd, until), end: Math.min(end, until) });
    });
    const outside = () => ({ start: -1, until: Number.POSITIVE_INFINITY });
    const first = region[0]?.start ?? limit;
    let move = 0;
    for (let hi = moves.length; move < hi; ) {
      const mid = (move + hi) >> 1;
      if ((moves[mid]?.at ?? 0) < first) move = mid + 1;
      else hi = mid;
    }
    stack.setContainers(0, moves[move - 1]?.containers ?? '', first, outside);

    let b = 0;
    for (let i = first; i < limit; ) {
      MARKUP.lastIndex = i;
      i = MARKUP.exec(text)?.index ?? limit;
      for (let m = moves[move]; m && m.at <= Math.min(i, limit - 1); m = moves[++move])
        stack.setContainers(m.keep, m.containers, m.at, outside);
      if (i >= limit) break;
      while ((region[b] as Block).end <= i) b++;
      const raw = (region[b] as Block).kind === 'raw';
      if (text[i] === '\\') i += !raw && ASCII_PUNCT.test(text[i + 1] ?? '') ? 2 : 1;
      else if (text[i] === '`') i = raw ? i + 1 : this.skipCodeSpan(i);
      else i = this.commentEnd(i, raw) ?? this.readTag(i, raw, stack);
    }
    for (const start of this.lasting)
      if (!closes.has(start)) closes.set(start, { innerEnd: limit, end: limit });
    this.pairByName(closes);
    const { hiding } = this;
    for (let k = hiding.length - 1; k >= 0; k--) {
      const h = hiding[k] as (typeof hiding)[number];
      h.end = closes.get(h.start)?.end ?? h.end;
      // The next one that ends later; those before it end inside this one or before its end.
      h.next = k + 1;
      while ((hiding[h.next]?.end ?? Number.POSITIVE_INFINITY) <= h.end)
        h.next = hiding[h.next]?.next ?? hiding.length;
    }
    return closes;
  }

  /**
   * A <p>, or an element that ends with its paragraph, goes on to a closing tag of its name that does not count, because
   * it is in code, a comment or an attribute. What looks like code to us may not be code to every renderer.
   */
  private pairByName(closes: Map<number, { innerEnd: number; end: number }>): void {
    const { text, limit, src } = this;
    const open = new Map<string, number[]>();
    let i = src.find('<', this.region[0]?.start ?? limit);
    for (; i !== -1 && i < limit; i = src.find('<', i)) {
      TAG_NAME.lastIndex = i;
      const m = TAG_NAME.exec(text);
      const end = m ? src.find('>', i) + 1 : 0;
      if (m && end > 0 && end <= limit) {
        const name = (m[2] ?? '').toLowerCase();
        const starts = open.get(name) ?? [];
        if (!m[1]) starts.push(i);
        const start = m[1] ? starts.pop() : undefined;
        if (start !== undefined && !closes.has(start)) {
          // Inside an attribute the element goes on behind the tag that holds it.
          const blank = src.blankAfter(start, limit);
          closes.set(start, blank > end ? { innerEnd: blank, end: blank } : { innerEnd: i, end });
        }
        open.set(name, starts);
      }
      i = m && end > 0 ? end : i + 1;
    }
  }

  /** Opens or closes the element of the tag at i, if there is one; returns where to go on. */
  private readTag(
    i: number,
    raw: boolean,
    stack: ElementStack<{ start: number; until: number }>,
  ): number {
    const { text, src, limit, lasting } = this;
    TAG_NAME.lastIndex = i;
    const m = TAG_NAME.exec(text);
    if (!m || this.inIndentedCode(i)) return i + 1;
    const name = (m[2] ?? '').toLowerCase();
    // A browser forgives errors in a tag; in a Markdown paragraph such a tag is text.
    const close = src.find('>', i);
    const forgiven = raw && close !== -1 && close < limit ? close + 1 : null;
    if (m[1]) {
      CLOSING_TAG.lastIndex = i;
      const length = CLOSING_TAG.exec(text)?.[0].length;
      const end = length === undefined ? forgiven : Math.min(i + length, limit);
      if (end === null) return i + 1;
      const start = stack.has('table') ? undefined : this.looseParts.get(name)?.pop();
      if (start !== undefined) this.closes?.set(start, { innerEnd: i, end });
      else stack.end(name, i, end);
      return end;
    }
    const tag = matchOpenTag(text, i, limit);
    const end = tag?.end ?? forgiven;
    if (end === null) return i + 1;
    const loose = TABLE_PARTS.has(name) && !stack.has('table');
    if (!loose) stack.start(name, i);
    if (VOID_ELEMENTS.has(name)) return end;
    if (tag) {
      const { reasons, colorReasons } = inspectElement(name, tag.attrs, {});
      if (reasons.length + colorReasons.length > 0)
        this.hiding.push({ start: i, end: src.blankAfter(end, limit), next: 0 });
    }
    if (text[end - 2] === '/') return end;
    if (loose) {
      const starts = this.looseParts.get(name) ?? [];
      starts.push(i);
      this.looseParts.set(name, starts);
      return end;
    }
    // "Never use <script> tags" in a sentence: without a closing tag the name alone does not hide the rest of the file.
    const named = !raw && tag !== null && hiddenByNameOnly(tag);
    if (!named && (raw ? name !== 'p' : outlivesParagraph(name))) lasting.push(i);
    if (RAW_TEXT.has(name)) {
      // Without its closing tag it takes in the rest, so no other tag ends it.
      const textEnd = src.rawTextEnd(name, end);
      if (textEnd === -1 || textEnd >= limit) {
        if (named) return end;
        stack.freeze();
        return end;
      }
      stack.push(name, { start: i, until: Number.POSITIVE_INFINITY });
      return textEnd;
    }
    let until = Number.POSITIVE_INFINITY;
    if (name === 'p') {
      // Markdown writes the next <p> where a paragraph starts, not between two blocks of HTML.
      const { textStarts } = this.scan;
      until = src.blankAfter(end, limit);
      if (raw) until = Math.max(until, textStarts[lowerBound(textStarts, end)] ?? limit);
    }
    stack.push(name, { start: i, until });
    return end;
  }
}

/** Text a Markdown renderer keeps out of the visible page, but a model reading the file sees. */
export interface MdAttribute {
  /** 'alt' (image), 'title' (link / image / reference definition), 'ref-label', 'front-matter', 'fence-info', or an HTML attribute name. */
  field: string;
  /** UTF-16 range of the value in the source. */
  start: number;
  end: number;
  value: string;
}

const MAX_ALT = 2000;
/** An escape, an opening bracket (of an image with its '!'), a closing one, or the start of something that binds tighter. */
const BRACKET = /\\[^\r\n]|!?\[|\]|`+|</g;
const AUTOLINK = /<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>/y;
/** What follows the text of an inline link or image: a destination and perhaps a title. */
const LINK_TARGET =
  /\(\s*(?:(?:<[^<>\r\n]*>|(?:[^\s()\\<]|\\\S|\([^\s()]*\))(?:[^\s()\\]|\\\S|\([^\s()]*\))*)(?:\s+(?:"[^"]{0,2000}"|'[^']{0,2000}'|\([^()]{0,2000}\)))?\s*)?\)/y;
/** The title may run over several lines, but not over a blank one. */
const LINK_TITLE =
  /\]\(\s*(?:<(?:[^<>\\\n]|\\.)*>|(?:[^\s()]|\([^\s()]*\))+)\s+(?:"((?:[^"\n]|\n(?![ \t\r]*\n)){1,2000})"|'((?:[^'\n]|\n(?![ \t\r]*\n)){1,2000})'|\(((?:[^()\n]|\n(?![ \t\r]*\n)){1,2000})\))\s*\)/g;
const REF_TITLE =
  /^ {0,3}\[(?:[^\]\n]{1,999})\]:[ \t]*\S+[ \t]+(?:"([^"\n]{1,2000})"|'([^'\n]{1,2000})'|\(([^()\n]{1,2000})\))[ \t]*$/gm;
const FRONT_MATTER = /^(?:\u{FEFF})?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u;
const TOML_FRONT_MATTER = /^(?:\u{FEFF})?\+\+\+[ \t]*\r?\n([\s\S]*?)\r?\n\+\+\+[ \t]*(?:\r?\n|$)/u;
/** The label behind the description of a reference-style image: "![description][label]", or "[]". */
const IMAGE_LABEL = /\[((?:[^\\[\]]|\\.){0,999})\]/y;
const HTML_TAG = /<[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*|\/)?>/g;
const TEXT_ATTRIBUTE =
  /\s(alt|title|aria-label|aria-description|placeholder|summary|content|label|data-[\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

const TEXT_ATTRIBUTE_NAME =
  /^(?:alt|title|aria-label|aria-description|placeholder|summary|content|label|data-[\w-]+)$/;

/** Labels match without regard to case and to the amount of white space. */
const labelKey = (label: string): string =>
  label.replace(/\s+/g, ' ').trim().toLowerCase().toUpperCase();

/**
 * Pairs the square brackets of each paragraph, innermost first as CommonMark does. Returns the image descriptions and
 * the bracketed texts that a reader sees: the text of a link, or a label that is itself the link. The label after a link
 * text ("[text][label]"), an image description and a definition are not shown.
 */
function pairBrackets(
  src: Source,
  { definitions, inlineStarts }: BlockScan,
): { alts: MdAttribute[]; shown: ReadonlySet<string> } {
  const { text } = src;
  const alts: MdAttribute[] = [];
  const shown = new Set<string>();
  const defined = new Set(definitions.map((d) => d.start));
  const keys = new Set(definitions.map((d) => labelKey(d.label.value)));
  let open: { start: number; image: boolean; nested: boolean }[] = [];
  /** Where the paragraph or heading ends. */
  let limit = 0;
  /** The closing bracket before, and whether it ends the label of a link. */
  let last = { at: -1, label: false };
  BRACKET.lastIndex = 0;
  for (let m = BRACKET.exec(text); m; m = BRACKET.exec(text)) {
    const token = m[0];
    if (m.index >= limit) {
      open = [];
      limit = inlineStarts[lowerBound(inlineStarts, m.index + 1)] ?? text.length;
      limit = src.blankAfter(m.index, limit);
    }
    if (token.startsWith('\\')) continue;
    if (token.startsWith('`')) {
      BRACKET.lastIndex = src.codeSpanEnd(m.index, limit);
    } else if (token === '<') {
      BRACKET.lastIndex = markupEnd(src, m.index, limit);
    } else if (token.endsWith('[')) {
      const image = token.length === 2;
      const outer = open.at(-1);
      if (outer) outer.nested = true;
      open.push({ start: m.index + token.length, image, nested: false });
    } else {
      const bracket = open.pop();
      if (!bracket) continue;
      const { start, image, nested } = bracket;
      const length = m.index - start;
      const behind = last.at === start - 2 && !last.label;
      last = { at: m.index, label: false };
      if (image) {
        if (length === 0 || length > MAX_ALT) continue;
        const source = text.slice(start, m.index);
        LINK_TARGET.lastIndex = m.index + 1;
        if (text[m.index + 1] === '(') {
          // On one line a malformed target is let through; over several, "](see below)" is more likely prose.
          if (/[\r\n]/.test(source) && !LINK_TARGET.test(text)) continue;
        } else {
          IMAGE_LABEL.lastIndex = m.index + 1;
          const found = IMAGE_LABEL.exec(text);
          const label = found && IMAGE_LABEL.lastIndex <= limit ? (found[1] ?? '') : '';
          // Without a definition the brackets are text, and shown. In "![label]" and "![label][]" the description is the
          // label, which is reported at its definition.
          if (!label.trim() || !keys.has(labelKey(unquote(label)))) continue;
        }
        // An image in the description of another one adds its words to that description.
        while ((alts.at(-1)?.start ?? -1) >= start) alts.pop();
        alts.push({ field: 'alt', start, end: m.index, value: unquote(source) });
      } else if (!nested && length <= MAX_LABEL && !defined.has(start - 1)) {
        const key = labelKey(unquote(text.slice(start, m.index)));
        last.label = behind && keys.has(key);
        if (!last.label) shown.add(key);
      }
    }
  }
  return { alts, shown };
}

/** End of the tag, autolink or comment at i, in which a bracket is no bracket; the next position when there is none. */
function markupEnd(src: Source, i: number, limit: number): number {
  const { text } = src;
  if (text.startsWith('<!--', i)) {
    const close = src.commentClose(i + 2);
    return close !== -1 && close + 3 <= limit ? close + 3 : i + 1;
  }
  const tag = matchOpenTag(text, i, limit);
  if (tag) return tag.end;
  AUTOLINK.lastIndex = i;
  return i + (AUTOLINK.exec(text)?.[0].length ?? 1);
}

/**
 * Values a Markdown renderer never shows on the page: image alt text, link and reference titles, reference labels
 * that appear nowhere else, front matter, fence info strings and text-bearing attributes of inline HTML (alt, title, aria-label, data-* …).
 * Fenced code is skipped (it is shown as code), by the same blocks as findMarkdownConstructs. The caller decides
 * which values are worth reporting.
 */
export function findMarkdownAttributes(text: string): MdAttribute[] {
  const out: MdAttribute[] = [];
  const src = new Source(text);
  const scan = scanBlocks(src);
  const { blocks, info, definitions } = scan;
  const code = blocks.filter((b) => b.kind === 'code');
  const starts = code.map((b) => b.start);
  const inCode = (pos: number): boolean => {
    const block = code[lowerBound(starts, pos + 1) - 1];
    return block !== undefined && pos < block.end;
  };
  const add = (field: string, start: number, value: string): void => {
    if (!value.trim() || inCode(start)) return;
    out.push({
      field,
      start,
      end: start + value.length,
      value: field === 'title' ? unquote(value) : value,
    });
  };
  const fm = FRONT_MATTER.exec(text) ?? TOML_FRONT_MATTER.exec(text);
  if (fm?.[1] !== undefined) add('front-matter', fm[0].indexOf(fm[1]), fm[1]);
  const { alts, shown } = pairBrackets(src, scan);
  append(
    out,
    alts.filter((a) => !inCode(a.start)),
  );
  const titles = new Set<number>();
  for (const { construct, label, title } of definitions) {
    if (construct) continue;
    if (!shown.has(labelKey(label.value))) out.push(label);
    if (title) {
      out.push(title);
      titles.add(title.start);
    }
  }
  LINK_TITLE.lastIndex = 0;
  for (let m = LINK_TITLE.exec(text); m; m = LINK_TITLE.exec(text)) {
    const value = m[1] ?? m[2] ?? m[3] ?? '';
    if (value.includes('\n')) {
      // A link ends with its paragraph.
      const next = scan.inlineStarts[lowerBound(scan.inlineStarts, m.index + 1)] ?? text.length;
      if (LINK_TITLE.lastIndex > src.blankAfter(m.index, next)) {
        LINK_TITLE.lastIndex = m.index + 2;
        continue;
      }
    }
    add('title', m.index + m[0].lastIndexOf(value), value);
  }
  for (const m of text.matchAll(REF_TITLE)) {
    const value = m[1] ?? m[2] ?? m[3] ?? '';
    const start = m.index + m[0].lastIndexOf(value);
    if (!titles.has(start)) add('title', start, value);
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
