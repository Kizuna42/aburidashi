import { matchPhrases } from '../phrases';
import { rate } from '../severity';
import type { AiTextSegment, Finding, Settings, Technique, TextMark } from '../types';
import { scanUnicodeWithRefs } from '../unicode';
import { classify } from './classify';
import { findSourceRegions, lineIndex, type SourceRegion } from './source';

/** What the web engine observes for one text-bearing element inside the sandboxed iframe. */
export interface HtmlObservation {
  selector: string;
  tag: string;
  /** Own text (direct text nodes, trimmed). */
  text: string;
  /** Offset of this text in the HTML source when found, else -1. */
  sourceOffset: number;
  display: string;
  visibility: string;
  /** Effective opacity (product over ancestors). */
  opacity: number;
  fontSizePx: number;
  /** Computed text colour 'rgb(...)'/'rgba(...)'. */
  color: string;
  /** Effective background colour behind the element (first non-transparent ancestor), 'rgb(...)'. */
  background: string;
  /** Bounding box in CSS px relative to the document. */
  rect: { x: number; y: number; w: number; h: number };
  /** Document scroll size in CSS px. */
  docSize: { w: number; h: number };
  clipped: boolean;
  ariaHidden: boolean;
  /** true when the element or an ancestor has the hidden attribute / display:none etc. */
  ancestorHidden: boolean;
  /**
   * The element paints its text with its own background (background-clip: text, as gradient headings do),
   * so a transparent colour is not hidden. Optional: when absent, transparent text over a gradient or image
   * background is reported as only possibly hidden.
   */
  backgroundClipText?: boolean;
}

/**
 * Turns observations into findings (css-hidden, css-offscreen, css-transparent, css-tiny, css-same-color).
 * aria-hidden is never a technique of its own: it is appended as evidence to the visual reason (DESIGN §2.2).
 */
export function classifyHtmlObservations(
  observations: readonly HtmlObservation[],
  settings: Settings,
  idFactory: () => string,
): { findings: Finding[]; hiddenOffsets: { start: number; end: number; findingId: string }[] } {
  return classify(observations, settings, idFactory);
}

const REGION_TECHNIQUE: Record<SourceRegion['construct'], Technique> = {
  'html-comment': 'html-comment',
  template: 'html-nonrendered',
  noscript: 'html-nonrendered',
  meta: 'metadata',
  title: 'metadata',
};
/**
 * Meta content and the title are ordinary page furniture unless they carry instructions; prose-like meta
 * (description, keywords …) is also reported when it is suspiciously long.
 */
const META_MAX_CHARS = 200;

/**
 * Source-level HTML checks without a DOM: comments, <template>, <noscript>, <meta content> and <title>, plus
 * scanUnicode over the source with numeric character references decoded.
 */
export function scanHtmlSource(
  html: string,
  idFactory: () => string,
): { findings: Finding[]; marks: TextMark[] } {
  const at = lineIndex(html);
  const findings: Finding[] = [];
  const marks: TextMark[] = [];
  for (const region of findSourceRegions(html)) {
    const phraseHits = matchPhrases(region.text);
    const textLength = region.text.replace(/\s+/gu, '').length;
    if (
      (region.construct === 'meta' || region.construct === 'title') &&
      phraseHits.length === 0 &&
      !(region.prose && textLength > META_MAX_CHARS)
    ) {
      continue;
    }
    if (region.conditional && phraseHits.length === 0) continue;
    const technique = REGION_TECHNIQUE[region.construct];
    const rating = rate({ technique, hiddenness: 'possible', phraseHits, textLength });
    const id = idFactory();
    const metrics: Record<string, string> = { construct: region.construct };
    if (region.field) metrics.field = region.field;
    findings.push({
      id,
      technique,
      severity: rating.severity,
      hiddenness: 'possible',
      score: rating.score,
      location: {
        part: region.construct === 'meta' || region.construct === 'title' ? 'metadata' : 'source',
        offset: region.start,
        length: region.end - region.start,
        ...at(region.start),
      },
      text: region.text,
      evidence: [{ method: 'source', metrics }],
      phraseHits,
      notes: rating.notes,
    });
    marks.push({ start: region.start, end: region.end, findingIds: [id], kind: 'hidden' });
  }
  // Numeric references (&#917577; …) are decoded first: a browser turns them into the very characters a model
  // then reads, while the raw source only shows ASCII.
  for (const f of scanUnicodeWithRefs(html, { idFactory, part: 'source', withLineColumn: true })) {
    findings.push(f);
    const { offset, length } = f.location;
    if (offset !== undefined && length !== undefined) {
      marks.push({
        start: offset,
        end: offset + length,
        findingIds: [f.id],
        kind: 'invisible-chars',
      });
    }
  }
  findings.sort((a, b) => (a.location.offset ?? 0) - (b.location.offset ?? 0));
  marks.sort((a, b) => a.start - b.start || b.end - a.end);
  return { findings, marks };
}

/** CSS display values that keep text on the same line as its neighbours. */
const INLINE_DISPLAY = /^(?:inline|contents|ruby)/;
/** Inline-level elements, for text whose element is display:none and so has no layout to go by. */
const INLINE_TAGS: ReadonlySet<string> = new Set(
  'a abbr b bdi bdo cite code data del dfn em font i ins kbd label mark q rp rt ruby s samp small span strong sub sup time u var'.split(
    ' ',
  ),
);
const CJK = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u{3000}-\u{303F}\u{FF00}-\u{FFEF}`;
/** CJK text is written without spaces, so inline neighbours that meet at a CJK character are glued. */
const CJK_END = new RegExp(`[${CJK}](?:[\\u{FE00}-\\u{FE0F}]|[\\u{E0100}-\\u{E01EF}])?$`, 'u');
const CJK_START = new RegExp(`^[${CJK}]`, 'u');

function isInline(o: HtmlObservation): boolean {
  return INLINE_DISPLAY.test(o.display) || (o.display === 'none' && INLINE_TAGS.has(o.tag));
}

function parentPath(selector: string): string {
  const i = selector.lastIndexOf(' > ');
  return i < 0 ? '' : selector.slice(0, i);
}

function within(selector: string, ancestor: string): boolean {
  return ancestor !== '' && selector.startsWith(`${ancestor} > `);
}

/**
 * Separator an HTML-to-text pipeline would put between two consecutive text nodes: nothing or a space
 * inside one line of flowing text, a newline between blocks. Selectors are full paths, so nesting shows.
 */
function separator(prev: HtmlObservation, next: HtmlObservation): string {
  const gap = CJK_END.test(prev.text) || CJK_START.test(next.text) ? '' : ' ';
  if (prev.selector === next.selector) return gap;
  const prevInline = isInline(prev);
  const nextInline = isInline(next);
  if (nextInline && within(next.selector, prev.selector)) return gap;
  if (prevInline && within(prev.selector, next.selector)) return gap;
  if (prevInline && nextInline) {
    const a = parentPath(prev.selector);
    const b = parentPath(next.selector);
    if (a === b || within(a, b) || within(b, a)) return gap;
  }
  return '\n';
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/** Builds aiText for HTML: visible and hidden text in document order. hiddenIds: selector → finding ids. */
export function htmlAiText(
  observations: readonly HtmlObservation[],
  hiddenIds: ReadonlyMap<string, string[]>,
): AiTextSegment[] {
  const segments: AiTextSegment[] = [];
  let prev: HtmlObservation | undefined;
  for (const o of observations) {
    if (!o.text.trim()) continue;
    const ids = hiddenIds.get(o.selector) ?? [];
    const hidden = ids.length > 0;
    const last = segments.at(-1);
    if (last && prev) last.text += separator(prev, o);
    if (last && last.hidden === hidden && sameIds(last.findingIds, ids)) last.text += o.text;
    else segments.push({ text: o.text, hidden, findingIds: [...ids], part: 'body' });
    prev = o;
  }
  return segments;
}
