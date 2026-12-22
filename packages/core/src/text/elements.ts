const set = (names: string): ReadonlySet<string> => new Set(names.split(' '));

const HEADINGS = set('h1 h2 h3 h4 h5 h6');
/** Elements that the HTML standard calls special, and <dialog>, which ends like one. */
const BLOCKS = set(
  'address applet area article aside base basefont blockquote body br button caption center col colgroup dd details ' +
    'desc dialog dir div dl dt embed fieldset figcaption figure footer foreignobject form frame frameset h1 h2 h3 h4 ' +
    'h5 h6 head header hgroup hr html iframe img input li link listing main marquee menu meta nav noembed noframes ' +
    'noscript object ol p ' +
    'param plaintext pre script search section select source style summary table tbody td template textarea tfoot th ' +
    'thead title tr track ul wbr xmp *quote *item',
);
/** An open <p> ends where one of these starts. */
const ENDS_PARAGRAPH = set(
  'address article aside blockquote center dd details dialog dir div dl dt fieldset figcaption figure footer form ' +
    'h1 h2 h3 h4 h5 h6 header hgroup hr li listing main menu nav ol p plaintext pre search section summary table ul xmp',
);
/** Elements that a browser opens again after a wrongly nested closing tag, until their own one. */
const FORMATTING = set('a b big code em font i nobr s small strike strong tt u');
const CELLS = set('td th caption');
/** Elements whose content is text up to their closing tag, whatever looks like a tag in it. */
export const RAW_TEXT = set('script style textarea title iframe noembed noframes xmp plaintext');

/** The blockquotes and list items of Markdown by the character that stands for them; they are no tag names. */
const CONTAINERS: Readonly<Record<string, string>> = { '>': '*quote', '-': '*item' };

/** What a closing tag cannot reach out of. <body> is here because its attributes hold for the whole page. */
const SCOPE =
  'applet body caption desc foreignobject html marquee object select table td template th';

/** Parts of a table; a browser drops their tags outside one. */
export const TABLE_PARTS = set('caption col colgroup tbody td tfoot th thead tr');

/** Whether an element stays open, or is opened again, when the Markdown paragraph that it is in ends. */
export function outlivesParagraph(name: string): boolean {
  return name !== 'p' && (BLOCKS.has(name) || FORMATTING.has(name));
}

/** Groups in which only the innermost open element matters; the key is no tag name. */
const GROUPS: readonly (readonly [string, ReadonlySet<string>])[] = [
  ['#block', BLOCKS],
  ['#heading', HEADINGS],
  // An item ends at the next one of the same list, whatever <div> or <p> is open in it.
  ['#item', new Set([...BLOCKS].filter((name) => !/^(?:address|div|p|dialog)$/.test(name)))],
  ['#table', set('table template caption colgroup thead tbody tfoot tr td th')],
  ['#option', set('select datalist optgroup option')],
  ['#ruby', set('ruby rb rt rp rtc')],
  // The scope of a closing tag in general, for a table part, for <li> and for <p>.
  ['#scope', set(SCOPE)],
  ['#scope-table', set('html table template')],
  ['#scope-li', set(`${SCOPE} ol ul`)],
  ['#scope-p', set(`${SCOPE} button`)],
];

const ROW_PARTS = set('td th caption colgroup tr');
const SECTION_PARTS = set('td th caption colgroup tr thead tbody tfoot');
/** For a start tag: the elements it ends when they are the innermost ones of a group. */
const ENDS: Readonly<Record<string, readonly [string, ReadonlySet<string>]>> = {
  li: ['#item', set('li')],
  dt: ['#item', set('dt dd')],
  dd: ['#item', set('dt dd')],
  td: ['#table', CELLS],
  th: ['#table', CELLS],
  tr: ['#table', ROW_PARTS],
  thead: ['#table', SECTION_PARTS],
  tbody: ['#table', SECTION_PARTS],
  tfoot: ['#table', SECTION_PARTS],
  caption: ['#table', SECTION_PARTS],
  colgroup: ['#table', SECTION_PARTS],
  option: ['#option', set('option')],
  optgroup: ['#option', set('option optgroup')],
  rt: ['#ruby', set('rb rt rp')],
  rp: ['#ruby', set('rb rt rp')],
};

function scopeOf(name: string): string {
  if (name === 'li' || name === '*item') return '#scope-li';
  if (name === 'p') return '#scope-p';
  return /^(?:table|thead|tbody|tfoot|tr|td|th|caption)$/.test(name) ? '#scope-table' : '#scope';
}

interface Entry<T> {
  name: string;
  data: T;
  open: boolean;
}

/**
 * The HTML elements that are open at a place, with the end tags that HTML lets an author leave out (</li>, </td>, </p> …).
 * Every step is constant or paid for by the elements it closes, so hostile nesting stays linear.
 */
export class ElementStack<T> {
  private readonly entries: Entry<T>[] = [];
  /** Positions in `entries`, innermost last, of the open elements with a name or in a group. */
  private readonly places = new Map<string, number[]>();
  /** Formatting elements that ended with an element around them, waiting for their own closing tag. */
  private readonly misnested = new Map<string, Entry<T>[]>();
  /** The Markdown containers around the text, outermost first: '>' is a quote and '-' a list item. */
  private containers = '';
  private frozen = false;

  /** `onEnd` gets the range of the closing tag; without one both numbers are where the element ends. */
  constructor(private readonly onEnd: (data: T, at: number, end: number) => void = () => {}) {}

  /** The data of the innermost open element. */
  get top(): T | undefined {
    return this.entries.at(-1)?.data;
  }

  has(name: string): boolean {
    return this.place(name) !== -1;
  }

  private place(key: string): number {
    return this.places.get(key)?.at(-1) ?? -1;
  }

  private keys(name: string): string[] {
    return [name, ...GROUPS.filter(([, names]) => names.has(name)).map(([key]) => key)];
  }

  push(name: string, data: T): void {
    for (const key of this.keys(name)) {
      const list = this.places.get(key) ?? [];
      list.push(this.entries.length);
      this.places.set(key, list);
    }
    this.entries.push({ name, data, open: true });
  }

  /** From here on the text is that of an element with raw text which is not closed: only closing tags count. */
  freeze(): void {
    this.frozen = true;
  }

  /** Ends the elements that a start tag ends. */
  start(name: string, at: number): void {
    if (this.frozen) return;
    const [group, names] = (Object.hasOwn(ENDS, name) && ENDS[name]) || ['', CELLS];
    for (;;) {
      const place = this.place(group);
      if (!names.has(this.entries[place]?.name ?? '')) break;
      this.closeFrom(place, at, at);
    }
    if (ENDS_PARAGRAPH.has(name) && this.place('p') > this.place('#scope-p'))
      this.closeFrom(this.place('p'), at, at);
    if (HEADINGS.has(name) && HEADINGS.has(this.entries.at(-1)?.name ?? '')) this.pop(at);
    if (name === 'a' && this.place('a') > this.place('#scope')) this.end('a', at, at);
  }

  /** Handles a closing tag. */
  end(name: string, at: number, end: number): void {
    const place = this.place(HEADINGS.has(name) ? '#heading' : name);
    const entry = this.entries[place];
    if (!entry) {
      const lost = this.misnested.get(name)?.pop();
      if (lost) this.onEnd(lost.data, at, end);
    } else if (BLOCKS.has(name)) {
      if (this.place(scopeOf(name)) <= place) this.closeFrom(place, at, end);
    } else if (this.place('#block') < place) {
      this.closeFrom(place, at, end);
    } else {
      // The blocks inside it stay open.
      entry.open = false;
      for (const key of this.keys(name)) this.places.get(key)?.pop();
      this.onEnd(entry.data, at, end);
    }
  }

  /** Ends the innermost element. */
  pop(at: number): void {
    this.closeFrom(this.entries.length - 1, at, at);
  }

  /**
   * Goes on to text in other Markdown containers; the first `keep` stay. What Markdown writes for the end of one is a
   * closing tag like any other: it does not reach out of a table or a <template>, and in a <script> it is text.
   */
  setContainers(keep: number, containers: string, at: number, data: () => T): void {
    const ended = this.containers.slice(keep);
    this.containers = containers;
    if (this.frozen || RAW_TEXT.has(this.entries.at(-1)?.name ?? '')) return;
    for (let i = ended.length - 1; i >= 0; i--) {
      // Before the next item of the same list only an </li> is written, and an <li> of HTML in the item takes it.
      const nextItem = i === 0 && ended[0] === '-' && containers[keep] === '-';
      const inner = nextItem && this.place('li') > this.place('*item');
      this.end(inner ? 'li' : (CONTAINERS[ended[i] ?? ''] ?? ''), at, at);
    }
    for (const kind of containers.slice(keep)) this.push(CONTAINERS[kind] ?? '', data());
  }

  private closeFrom(place: number, at: number, end: number): void {
    let formatting: Entry<T>[] = [];
    while (this.entries.length > place) {
      const entry = this.entries.pop() as Entry<T>;
      if (!entry.open) continue;
      for (const key of this.keys(entry.name)) this.places.get(key)?.pop();
      if (this.entries.length === place) this.onEnd(entry.data, at, end);
      else if (FORMATTING.has(entry.name)) formatting.push(entry);
      else this.onEnd(entry.data, at, at);
      if (CELLS.has(entry.name)) {
        // Formatting does not go on in the next cell.
        for (const inner of formatting) this.onEnd(inner.data, at, at);
        formatting = [];
      }
    }
    while (this.entries.at(-1)?.open === false) this.entries.pop();
    for (const entry of formatting.reverse()) {
      const list = this.misnested.get(entry.name) ?? [];
      list.push(entry);
      this.misnested.set(entry.name, list);
    }
  }
}
