import { append } from '../append';
import { makeIdFactory } from '../ids';
import { matchPhrases } from '../phrases';
import { rate } from '../severity';
import {
  type AiTextSegment,
  type CoverageEntry,
  DEFAULT_SETTINGS,
  type Evidence,
  type Finding,
  type Hiddenness,
  type Location,
  type PartialScan,
  type Technique,
  type TextMark,
} from '../types';
import { scanUnicode } from '../unicode';
import { visibleLine } from '../visible';
import { WHITE } from './color';
import {
  appFields,
  coreFields,
  customFields,
  customXmlFields,
  docVarFields,
  type MetaField,
} from './meta';
import {
  DOCX_LIMITS,
  DocxLimitError,
  type DocxLimits,
  DocxPackage,
  type Relationship,
} from './package';

export { DOCX_LIMITS, DocxLimitError, type DocxLimits } from './package';

import { StyleSheet } from './styles';
import { parseTheme } from './theme';
import {
  behindTextFills,
  distinctFills,
  type HiddenTechnique,
  newContext,
  type Para,
  pageBackground,
  pageRoom,
  type WalkEnv,
  walkBlock,
} from './walk';
import { attr, child, childrenNamed, type Document, type Element, isEl } from './xml';

/** Metadata values longer than this are reported even without instruction phrases. */
const META_MAX_PLAIN = 200;
const NOTE_TYPES = new Set(['separator', 'continuationSeparator', 'continuationNotice']);
const HIDDENNESS_RANK: Record<Hiddenness, number> = { certain: 2, likely: 1, possible: 0 };
const MAX_EVIDENCE = 6;
/** Relationship types whose target is a whole file of its own: imported content, Office files, OLE objects. */
const EMBEDDED_TYPES = new Set(['afchunk', 'package', 'oleobject']);
/** Embedded part names listed in the coverage detail, and the code points kept of each. */
const MAX_EMBEDDED_LISTED = 5;
const MAX_EMBEDDED_NAME = 80;

/** A file that a scanned part embeds, or links to outside the package. */
interface EmbeddedFile {
  name: string;
  linked: boolean;
}

interface Block {
  part: string;
  start: number;
  end: number;
}

interface Interval {
  start: number;
  end: number;
  id: string;
}

/** Reasons that hide a whole line or paragraph. */
const LAYOUT_ELEMENTS: ReadonlySet<unknown> = new Set(['w:spacing', 'w:trHeight', 'w:ind']);

/** The layout that hides a run, if that is the reason. A run hidden by itself stays a finding of its own beside it. */
function hidingLayout(evidence: readonly Evidence[]): unknown {
  const element = evidence[0]?.metrics.element;
  return LAYOUT_ELEMENTS.has(element) ? element : undefined;
}

interface Span {
  technique: HiddenTechnique;
  hiddenness: Hiddenness;
  evidence: Evidence[];
  start: number;
  text: string;
}

function nonSpaceLength(text: string): number {
  let n = 0;
  for (const ch of text) if (!/\s/u.test(ch)) n++;
  return n;
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

const byNaturalName = (a: string, b: string): number =>
  a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

/** Collects the text the machine reads, findings, marks and hidden ranges in one coordinate space. */
class Collector {
  text = '';
  readonly blocks: Block[] = [];
  readonly intervals: Interval[] = [];
  readonly marks: TextMark[] = [];
  readonly findings: Finding[] = [];
  readonly nextId = makeIdFactory('docx');

  section(label: string): void {
    this.text += `${this.text ? '\n\n' : ''}— ${label} —\n`;
  }

  /** text is what this.text holds at the location: slicing the growing string would copy it for every finding. */
  finding(
    technique: Technique,
    hiddenness: Hiddenness,
    location: Location & { offset: number; length: number },
    text: string,
    evidence: Evidence[],
  ): Finding {
    const phraseHits = matchPhrases(text);
    const rating = rate({
      technique,
      hiddenness,
      phraseHits,
      textLength: nonSpaceLength(text),
      text,
    });
    const f: Finding = {
      id: this.nextId(),
      technique,
      severity: rating.severity,
      hiddenness,
      score: rating.score,
      location,
      text,
      evidence,
      phraseHits,
      notes: rating.notes,
    };
    this.findings.push(f);
    const end = location.offset + location.length;
    this.marks.push({ start: location.offset, end, findingIds: [f.id], kind: 'hidden' });
    this.intervals.push({ start: location.offset, end, id: f.id });
    return f;
  }

  /** Paragraphs of one part; adjacent hidden runs sharing a technique become one finding. */
  paragraphs(paras: readonly Para[], part: string): void {
    const start = this.text.length;
    paras.forEach((para, i) => {
      if (i > 0) this.text += '\n';
      let open: Span | undefined;
      /** White space since the open span ended; part of it only if the span goes on. */
      let gap = '';
      const close = (): void => {
        if (open) {
          this.finding(
            open.technique,
            open.hiddenness,
            { part, offset: open.start, length: open.text.length },
            open.text,
            open.evidence,
          );
        }
        open = undefined;
      };
      for (const r of para.runs) {
        const s = this.text.length;
        this.text += r.text;
        const blank = !/\S/u.test(r.text);
        const h = r.hidden;
        if (h && !blank) {
          if (
            open?.technique === h.technique &&
            hidingLayout(open.evidence) === hidingLayout(h.evidence)
          ) {
            open.text += gap + r.text;
            if (HIDDENNESS_RANK[h.hiddenness] < HIDDENNESS_RANK[open.hiddenness]) {
              open.hiddenness = h.hiddenness;
            }
            open.evidence = mergeEvidence(open.evidence, h.evidence);
          } else {
            close();
            open = { ...h, evidence: [...h.evidence], start: s, text: r.text };
          }
          gap = '';
        } else if (blank) gap += r.text;
        else close();
      }
      close();
    });
    this.blocks.push({ part, start, end: this.text.length });
  }

  /** Unicode smuggling checks over every block (body, notes, comments, metadata values). */
  unicode(): void {
    for (const b of this.blocks) {
      const found = scanUnicode(this.text.slice(b.start, b.end), {
        idFactory: this.nextId,
        part: b.part,
        baseOffset: b.start,
      });
      for (const f of found) {
        this.findings.push(f);
        const { offset, length } = f.location;
        if (offset === undefined || length === undefined) continue;
        const end = offset + length;
        this.marks.push({ start: offset, end, findingIds: [f.id], kind: 'invisible-chars' });
        if (f.technique !== 'ivs-legit') this.intervals.push({ start: offset, end, id: f.id });
      }
    }
  }

  /** aiText: every block in order, split where hidden ranges start and end. */
  aiText(): AiTextSegment[] {
    const segs: AiTextSegment[] = [];
    const push = (seg: AiTextSegment): void => {
      const prev = segs.at(-1);
      if (
        prev &&
        prev.hidden === seg.hidden &&
        prev.part === seg.part &&
        prev.findingIds.join() === seg.findingIds.join()
      ) {
        prev.text += seg.text;
      } else segs.push(seg);
    };
    // Blocks follow each other in the text and every interval lies in one of them.
    const intervals = [...this.intervals].sort((x, y) => x.start - y.start);
    let next = 0;
    this.blocks.forEach((b, i) => {
      if (i > 0) push({ text: '\n\n', hidden: false, findingIds: [], part: b.part });
      const events: Array<{ at: number; open: boolean; id: string }> = [];
      for (; next < intervals.length; next++) {
        const iv = intervals[next] as Interval;
        if (iv.start >= b.end) break;
        if (iv.end <= iv.start) continue;
        events.push(
          { at: iv.start, open: true, id: iv.id },
          { at: iv.end, open: false, id: iv.id },
        );
      }
      events.sort((x, y) => x.at - y.at || Number(x.open) - Number(y.open));
      const active: string[] = [];
      let pos = b.start;
      const emit = (to: number): void => {
        if (to > pos) {
          push({
            text: this.text.slice(pos, to),
            hidden: active.length > 0,
            findingIds: [...active],
            part: b.part,
          });
        }
        pos = Math.max(pos, to);
      };
      for (const ev of events) {
        emit(ev.at);
        if (ev.open) active.push(ev.id);
        else active.splice(active.indexOf(ev.id), 1);
      }
      emit(b.end);
    });
    return segs;
  }
}

function mergeEvidence(a: Evidence[], b: Evidence[]): Evidence[] {
  const out = [...a];
  const seen = new Set(a.map((e) => JSON.stringify(e)));
  for (const e of b) {
    const key = JSON.stringify(e);
    if (seen.has(key) || out.length >= MAX_EVIDENCE) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

/** The parts to read, from the relationships (falling back to conventional names). */
interface PartMap {
  main: string;
  styles?: string | undefined;
  theme?: string | undefined;
  settings?: string | undefined;
  headers: string[];
  footers: string[];
  footnotes?: string | undefined;
  endnotes?: string | undefined;
  comments?: string | undefined;
  core?: string | undefined;
  app?: string | undefined;
  custom?: string | undefined;
  /** customXml/item*.xml data parts. */
  customXml: string[];
}

/** Unreadable relationships count as none, but a size-limit breach stops the scan. */
function noRels(e: unknown): Relationship[] {
  if (e instanceof DocxLimitError) throw e;
  return [];
}

async function locateParts(pkg: DocxPackage): Promise<PartMap> {
  const rootRels = await pkg.rels('').catch(noRels);
  const isPart = (r: Relationship, type: string): boolean =>
    r.type === type && !r.external && pkg.has(r.target);
  const declared = rootRels.find((r) => isPart(r, 'officeDocument'));
  const main = declared?.target ?? 'word/document.xml';
  if (!pkg.has(main)) {
    throw new Error('Not a Word document: word/document.xml is missing from the package.');
  }
  const dir = main.slice(0, main.lastIndexOf('/') + 1);
  const rels = await pkg.rels(main).catch(noRels);
  const all = (type: string, pattern: RegExp): string[] => {
    const fromRels = rels.filter((r) => isPart(r, type)).map((r) => r.target);
    const found =
      fromRels.length > 0 || rels.length > 0
        ? fromRels
        : pkg.paths().filter((p) => pattern.test(p));
    return [...new Set(found)].sort(byNaturalName);
  };
  const one = (type: string, fallback: string, from = rels): string | undefined =>
    from.find((r) => isPart(r, type))?.target ?? (pkg.has(fallback) ? fallback : undefined);
  const esc = dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').toLowerCase();
  return {
    main,
    styles: one('styles', `${dir}styles.xml`),
    theme: one('theme', `${dir}theme/theme1.xml`),
    settings: one('settings', `${dir}settings.xml`),
    headers: all('header', new RegExp(`^${esc}header\\d*\\.xml$`)),
    footers: all('footer', new RegExp(`^${esc}footer\\d*\\.xml$`)),
    footnotes: one('footnotes', `${dir}footnotes.xml`),
    endnotes: one('endnotes', `${dir}endnotes.xml`),
    comments: one('comments', `${dir}comments.xml`),
    core: one('core-properties', 'docProps/core.xml', rootRels),
    app: one('extended-properties', 'docProps/app.xml', rootRels),
    custom: one('custom-properties', 'docProps/custom.xml', rootRels),
    customXml: pkg
      .paths()
      .filter((p) => /^customxml\/item\d+\.xml$/.test(p))
      .sort(byNaturalName),
  };
}

function hasText(paras: readonly Para[]): boolean {
  return paras.some((p) => p.runs.some((r) => /[^ \t\n\r]/.test(r.text)));
}

/** Footnotes / endnotes without Word's separator pseudo-notes. */
function notes(root: Element, local: 'footnote' | 'endnote'): Element[] {
  return childrenNamed(root, 'w', local).filter((n) => !NOTE_TYPES.has(attr(n, 'w', 'type') ?? ''));
}

/**
 * DOCX (ZIP of WordprocessingML). Reads word/document.xml, header*.xml, footer*.xml, footnotes.xml,
 * endnotes.xml, comments.xml and docProps/core.xml + app.xml + custom.xml with JSZip + @xmldom/xmldom
 * (no DOM APIs — must run in a Web Worker and in Node).
 * Techniques: docx-vanish (w:vanish / w:specVanish, incl. via run style), docx-same-color (w:color equals
 * page background w:background or paragraph/run shading, or white on default white page),
 * docx-tiny (w:sz < 2pt, or < 3pt and < 0.3 × the body size; glyphs squeezed by w:w, or cut off by a line or row of
 * fixed height), off-page (text boxes, negative indents), docx-comment, metadata (docProps fields), plus scanUnicode on all text.
 * view: { kind: 'text', syntax: 'docx', text: paragraphs joined by newline (hidden runs included), marks }.
 */
export async function scanDocx(
  bytes: Uint8Array,
  limits: DocxLimits = DOCX_LIMITS,
): Promise<PartialScan> {
  const pkg = await DocxPackage.open(bytes, limits);
  try {
    return await scanPackage(pkg);
  } catch (e) {
    if (e instanceof RangeError) {
      // Deep nesting overflows the stack; anything else (string or buffer length) is sheer size.
      throw /call stack/i.test(e.message)
        ? new Error('This DOCX is nested too deeply to be scanned safely.')
        : new DocxLimitError('it is too large to hold in memory');
    }
    throw e;
  }
}

/**
 * Files embedded through the given parts, and files outside the package that they link to in the same way. A reader
 * sees them (Word merges an aFChunk into the page) or can open them, and extractors may read them, but they are
 * not scanned. A chart's own workbook hangs off the chart part and only repeats the chart's data, so it is not
 * among them.
 */
async function embeddedParts(
  pkg: DocxPackage,
  sources: readonly string[],
  onUnreadable: (relsOf: string) => void,
): Promise<EmbeddedFile[]> {
  const found = new Map<string, EmbeddedFile>();
  for (const source of sources) {
    try {
      for (const rel of await pkg.rels(source)) {
        if (!EMBEDDED_TYPES.has(rel.type.toLowerCase())) continue;
        const linked = rel.external === true;
        found.set(`${linked} ${rel.target}`, { name: rel.target, linked });
      }
    } catch (e) {
      if (e instanceof DocxLimitError || e instanceof RangeError) throw e;
      onUnreadable(source);
    }
  }
  return [...found.values()].sort((a, b) => byNaturalName(a.name, b.name));
}

/**
 * 'N embedded parts not scanned: a, b (linked) and 3 more'. The names come from the file, so each is one safe line.
 */
function embeddedDetail(files: readonly EmbeddedFile[]): string {
  const listed = files.slice(0, MAX_EMBEDDED_LISTED).map(({ name, linked }) => {
    const chars = Array.from(name);
    const cut = chars.length > MAX_EMBEDDED_NAME;
    const shown = visibleLine(cut ? `${chars.slice(0, MAX_EMBEDDED_NAME).join('')}…` : name);
    return linked ? `${shown} (linked)` : shown;
  });
  const rest = files.length - listed.length;
  return `${files.length} embedded parts not scanned: ${listed.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`;
}

async function scanPackage(pkg: DocxPackage): Promise<PartialScan> {
  const parts = await locateParts(pkg);
  const unreadable: string[] = [];
  const optional = async (path: string | undefined): Promise<Document | null> => {
    if (!path) return null;
    try {
      return await pkg.xml(path);
    } catch (e) {
      if (e instanceof DocxLimitError || e instanceof RangeError) throw e;
      unreadable.push(path);
      return null;
    }
  };

  let document: Document | null;
  try {
    document = await pkg.xml(parts.main);
  } catch (e) {
    if (e instanceof RangeError || e instanceof DocxLimitError) throw e;
    throw new Error(`Not a valid DOCX file: ${e instanceof Error ? e.message : String(e)}`);
  }
  const root = document?.documentElement;
  const body = child(root ?? undefined, 'w', 'body');
  if (!root || !isEl(root, 'w', 'document') || !body) {
    throw new Error(`Not a Word document: ${parts.main} does not contain a WordprocessingML body.`);
  }

  const [themeDoc, settingsDoc, stylesDoc] = await Promise.all([
    optional(parts.theme),
    optional(parts.settings),
    optional(parts.styles),
  ]);
  const theme = parseTheme(themeDoc, settingsDoc);
  const sheet = new StyleSheet(stylesDoc, theme);

  const pageParts: Array<{ part: string; root: Element }> = [];
  for (const part of [...parts.headers, ...parts.footers]) {
    const el = (await optional(part))?.documentElement;
    if (el) pageParts.push({ part, root: el });
  }
  const env: WalkEnv = {
    sheet,
    theme,
    page: pageBackground(root, theme),
    behindFills: distinctFills(
      [root, ...pageParts.map((p) => p.root)].flatMap((el) => behindTextFills(el, theme)),
    ),
    minHalfPt: DEFAULT_SETTINGS.minFontPt * 2,
    bodyHalfPt: sheet.effective({ pStyle: sheet.defaultParagraphStyle, direct: {} }).sizeHalfPt,
    minContrast: DEFAULT_SETTINGS.minContrast,
    ...pageRoom(body),
  };
  const walk = (el: Element, e: WalkEnv = env): Para[] => {
    const out: Para[] = [];
    walkBlock(el, newContext(e), out);
    return out;
  };

  const out = new Collector();
  let paragraphCount = 0;
  const emit = (part: string, paras: Para[], withHeading: boolean): void => {
    if (withHeading) {
      if (!hasText(paras)) return;
      out.section(basename(part));
    }
    paragraphCount += paras.length;
    out.paragraphs(paras, part);
  };

  emit(parts.main, walk(body), false);
  for (const { part, root: el } of pageParts) emit(part, walk(el), true);
  for (const [path, local] of [
    [parts.footnotes, 'footnote'],
    [parts.endnotes, 'endnote'],
  ] as const) {
    const el = (await optional(path))?.documentElement;
    if (path && el)
      emit(
        path,
        notes(el, local).flatMap((n) => walk(n)),
        true,
      );
  }

  const commentCount = await scanComments(out, parts.comments, optional, env, walk);
  const metaCount = await scanMetadata(out, parts, optional);
  out.unicode();

  const textParts = [
    parts.main,
    ...parts.headers,
    ...parts.footers,
    ...[parts.footnotes, parts.endnotes].filter((p) => p !== undefined),
  ];
  let commentsRead = !parts.comments || !unreadable.includes(parts.comments);
  const sources = parts.comments ? [...textParts, parts.comments] : textParts;
  const embedded = await embeddedParts(pkg, sources, (part) => {
    if (part === parts.comments) commentsRead = false;
    else unreadable.push(`${part} (relationships)`);
  });

  const partCount = 1 + pageParts.length + (parts.footnotes ? 1 : 0) + (parts.endnotes ? 1 : 0);
  const nonText = [
    parts.comments,
    parts.core,
    parts.app,
    parts.custom,
    parts.settings,
    ...parts.customXml,
  ];
  const failedText = unreadable.filter((p) => !nonText.includes(p));
  const coverage: CoverageEntry[] = [
    {
      check: 'docx-runs',
      status: failedText.length > 0 ? 'partial' : 'done',
      detail:
        `${paragraphCount} paragraphs in ${partCount} parts` +
        (failedText.length > 0 ? `; unreadable: ${failedText.join(', ')}` : ''),
    },
    {
      check: 'docx-comments',
      status: commentsRead ? 'done' : 'partial',
      detail: `${commentCount} comments`,
    },
    {
      check: 'docx-metadata',
      status: unreadable.some((p) => nonText.slice(1).includes(p)) ? 'partial' : 'done',
      detail: `${metaCount} fields`,
    },
    ...(embedded.length > 0
      ? [
          {
            check: 'docx-embedded',
            status: 'skipped',
            detail: embeddedDetail(embedded),
          } satisfies CoverageEntry,
        ]
      : []),
    { check: 'unicode', status: 'done' },
    { check: 'phrases', status: 'done' },
  ];

  out.marks.sort((a, b) => a.start - b.start || b.end - a.end);
  return {
    kind: 'docx',
    findings: out.findings,
    aiText: out.aiText(),
    coverage,
    view: { kind: 'text', syntax: 'docx', text: out.text, marks: out.marks },
  };
}

async function scanComments(
  out: Collector,
  path: string | undefined,
  load: (path: string | undefined) => Promise<Document | null>,
  env: WalkEnv,
  walk: (el: Element, e: WalkEnv) => Para[],
): Promise<number> {
  const root = (await load(path))?.documentElement;
  if (!path || !root) return 0;
  const marginEnv: WalkEnv = {
    ...env,
    page: { kind: 'rgb', rgb: WHITE, alpha: 1, element: 'page' },
    behindFills: [],
  };
  const comments = childrenNamed(root, 'w', 'comment')
    .map((el) => ({ el, paras: walk(el, marginEnv) }))
    .filter((c) => hasText(c.paras));
  if (comments.length === 0) return 0;
  out.section(basename(path));
  const start = out.text.length;
  comments.forEach(({ el, paras }, i) => {
    if (i > 0) out.text += '\n';
    const s = out.text.length;
    const text = paras.map((p) => p.runs.map((r) => r.text).join('')).join('\n');
    out.text += text;
    const author = attr(el, 'w', 'author')?.trim();
    out.finding('docx-comment', 'possible', { part: path, offset: s, length: text.length }, text, [
      {
        method: 'xml',
        metrics: { element: 'w:comment', value: author || `id ${attr(el, 'w', 'id') ?? '?'}` },
      },
    ]);
  });
  out.blocks.push({ part: path, start, end: out.text.length });
  return comments.length;
}

/** Reports metadata fields that carry instructions, invisible characters or unusually long text. */
async function scanMetadata(
  out: Collector,
  parts: PartMap,
  load: (path: string | undefined) => Promise<Document | null>,
): Promise<number> {
  const fields: MetaField[] = [];
  if (parts.core) append(fields, coreFields(await load(parts.core), parts.core));
  if (parts.app) append(fields, appFields(await load(parts.app), parts.app));
  if (parts.custom) append(fields, customFields(await load(parts.custom), parts.custom));
  if (parts.settings) append(fields, docVarFields(await load(parts.settings), parts.settings));
  for (const part of parts.customXml) append(fields, customXmlFields(await load(part), part));
  const probeId = (): string => 'probe';
  const flagged = fields.filter(
    (f) =>
      matchPhrases(f.value).length > 0 ||
      [...f.value].length > META_MAX_PLAIN ||
      scanUnicode(f.value, { idFactory: probeId }).some((u) => u.technique !== 'ivs-legit'),
  );
  if (flagged.length > 0) out.section('docProps');
  flagged.forEach((f, i) => {
    out.text += `${i > 0 ? '\n' : ''}${f.field}: `;
    const start = out.text.length;
    out.text += f.value;
    out.finding(
      'metadata',
      'possible',
      { part: f.part, offset: start, length: f.value.length },
      f.value,
      [{ method: 'source', metrics: { construct: 'docprops', field: f.field } }],
    );
    out.blocks.push({ part: f.part, start, end: out.text.length });
  });
  return fields.length;
}
