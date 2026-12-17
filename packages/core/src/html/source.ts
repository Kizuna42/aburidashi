import { LineIndex } from '../unicode/lines';

/** One non-rendered construct found in HTML source. Offsets are UTF-16 indices into the source. */
export interface SourceRegion {
  construct: 'html-comment' | 'template' | 'noscript' | 'meta' | 'title';
  /** Span reported to the user (comment body, element content, or the whole meta tag). */
  start: number;
  end: number;
  /** Text a machine reads from the construct (tags stripped, entities decoded). */
  text: string;
  /** meta: the name / property / http-equiv / itemprop attribute. */
  field?: string;
  /** meta: the name is one whose content is long prose by convention (description, keywords …). */
  prose?: boolean;
}

/** Elements whose content is raw text (no tags, no comments) until the matching end tag. */
const RAW_TEXT: ReadonlySet<string> = new Set([
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
]);
/**
 * Meta names whose content is page furniture a summariser may read as prose. Long content under these names is
 * reported even without instruction phrases; any other meta (and <title>) is reported only on a phrase hit.
 */
const META_PROSE_NAME =
  /^(?:description|keywords|abstract|summary|subject|og:description|twitter:description|dc\.description|citation_abstract|ai[-_:.].+)$/;
const TAG_OPEN = /<(\/?)([a-zA-Z][^\s/>]*)/y;
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u{a0}',
};

/** Decodes numeric references and the handful of named entities that matter for reading text. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, ref: string) => {
    if (ref.startsWith('#')) {
      const cp =
        ref[1] === 'x' || ref[1] === 'X' ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return NAMED_ENTITIES[ref.toLowerCase()] ?? m;
  });
}

/** Text content of an HTML fragment: comments, scripts and styles dropped, tags removed. */
export function fragmentText(fragment: string): string {
  return decodeEntities(
    fragment
      .replace(/<!--[\s\S]*?(?:--!?>|$)/g, ' ')
      .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
      .replace(/<\/?[a-zA-Z][^>]*>/g, ' '),
  )
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Index just past the '>' that closes a tag whose name ends at `from` (quoted values may hold '>'). */
function tagEnd(html: string, from: number): number {
  let prev = '';
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (c === '>') return i + 1;
    if ((c === '"' || c === "'") && prev === '=') {
      const close = html.indexOf(c, i + 1);
      if (close < 0) return html.length;
      i = close;
      prev = c;
      continue;
    }
    if (c !== undefined && !/\s/.test(c)) prev = c;
  }
  return html.length;
}

function closingTag(html: string, name: string, from: number): { start: number; end: number } {
  const re = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
  re.lastIndex = from;
  const m = re.exec(html);
  if (!m) return { start: html.length, end: html.length };
  return { start: m.index, end: tagEnd(html, m.index + m[0].length) };
}

function attributes(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of raw.matchAll(ATTRIBUTE)) {
    const name = m[1]?.toLowerCase();
    if (name && !out.has(name)) out.set(name, decodeEntities(m[2] ?? m[3] ?? m[4] ?? ''));
  }
  return out;
}

/** Conditional comments (<!--[if IE]> … <![endif]-->) and their down-level-revealed halves are markup. */
function isConditionalComment(body: string): boolean {
  const t = body.trim();
  return /^\[if\b/i.test(t) || /^<!\[endif\]/i.test(t) || /^\[endif\]/i.test(t) || t === '<!';
}

/**
 * A small forgiving tokenizer (no DOM) that finds the HTML constructs a browser never paints but a
 * text pipeline may still hand to a model: comments, <template> and <noscript> content, every <meta> content
 * and the <title>. Raw-text elements (script, style, textarea, …) are skipped.
 */
export function findSourceRegions(html: string): SourceRegion[] {
  const regions: SourceRegion[] = [];
  const templates: number[] = [];
  const n = html.length;
  let i = 0;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const bodyStart = lt + 4;
      let bodyEnd: number;
      let end: number;
      if (html.startsWith('>', bodyStart) || html.startsWith('->', bodyStart)) {
        bodyEnd = bodyStart;
        end = html.indexOf('>', bodyStart) + 1;
      } else {
        const close = /--!?>/g;
        close.lastIndex = bodyStart;
        const m = close.exec(html);
        bodyEnd = m ? m.index : n;
        end = m ? m.index + m[0].length : n;
      }
      const body = html.slice(bodyStart, bodyEnd);
      if (body.replace(/\s+/gu, '').length >= 3 && !isConditionalComment(body)) {
        regions.push({
          construct: 'html-comment',
          start: bodyStart + body.length - body.trimStart().length,
          end: bodyEnd - (body.length - body.trimEnd().length),
          text: body.trim(),
        });
      }
      i = end;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const gt = html.indexOf('>', lt + 2);
      i = gt < 0 ? n : gt + 1;
      continue;
    }
    TAG_OPEN.lastIndex = lt;
    const m = TAG_OPEN.exec(html);
    if (!m) {
      i = lt + 1;
      continue;
    }
    const name = (m[2] ?? '').toLowerCase();
    const end = tagEnd(html, lt + m[0].length);
    i = end;
    if (m[1] === '/') {
      if (name === 'template') {
        const start = templates.pop();
        if (start !== undefined && templates.length === 0)
          pushContent(regions, html, 'template', start, lt);
      }
      continue;
    }
    if (name === 'template') {
      templates.push(end);
    } else if (name === 'plaintext') {
      break;
    } else if (RAW_TEXT.has(name)) {
      const close = closingTag(html, name, end);
      if (name === 'title' && templates.length === 0) {
        const text = decodeEntities(html.slice(end, close.start)).replace(/\s+/gu, ' ').trim();
        if (text)
          regions.push({ construct: 'title', start: end, end: close.start, text, field: 'title' });
      }
      i = close.end;
    } else if (templates.length > 0) {
      // Inside a template everything is reported once, as the template's text.
    } else if (name === 'noscript') {
      pushContent(regions, html, 'noscript', end, closingTag(html, name, end).start);
    } else if (name === 'meta') {
      const attrs = attributes(html.slice(lt + m[0].length, end - 1));
      const field = (
        attrs.get('name') ??
        attrs.get('property') ??
        attrs.get('http-equiv') ??
        attrs.get('itemprop') ??
        ''
      ).toLowerCase();
      const content = attrs.get('content')?.trim();
      if (content) {
        regions.push({
          construct: 'meta',
          start: lt,
          end,
          text: content,
          field,
          prose: META_PROSE_NAME.test(field),
        });
      }
    }
  }
  const outer = templates[0];
  if (outer !== undefined) pushContent(regions, html, 'template', outer, n);
  return regions.sort((a, b) => a.start - b.start);
}

function pushContent(
  regions: SourceRegion[],
  html: string,
  construct: 'template' | 'noscript',
  start: number,
  end: number,
): void {
  const text = fragmentText(html.slice(start, end));
  if (text) regions.push({ construct, start, end, text });
}

/**
 * Maps UTF-16 offsets to 1-based line/column; built once per source. Same rules as every other source
 * position (unicode/lines.ts): columns count code points; LF, CRLF and a lone CR end a line.
 */
export function lineIndex(text: string): (offset: number) => { line: number; column: number } {
  const lines = new LineIndex(text);
  return (offset) => lines.at(offset);
}
