import { append } from '../append';
import { makeIdFactory } from '../ids';
import { matchPhrases } from '../phrases';
import { rate } from '../severity';
import type {
  AiTextSegment,
  CoverageEntry,
  Evidence,
  Finding,
  Hiddenness,
  PartialScan,
  TextMark,
} from '../types';
import { scanUnicode, scanUnicodeWithRefs, stripInvisible } from '../unicode';
import { classify, isBidiMark, nonSpaceLength } from '../unicode/chars';
import { LineIndex } from '../unicode/lines';
import {
  findMarkdownAttributes,
  findMarkdownConstructs,
  type MdAttribute,
  type MdConstruct,
} from './markdown';

/** Unrendered Markdown values (alt, titles, front matter …) longer than this are reported without phrases. */
const LONG_ATTRIBUTE = 200;

const PART = 'body';

interface HiddenRange {
  start: number;
  end: number;
  id: string;
}

/**
 * Plain text and Markdown. Runs scanUnicode over the whole text (withLineColumn), and for Markdown also finds
 * md-comment (<!-- ... --> and reference-style comments like [//]: # (...)) and md-hidden-html
 * (inline HTML a renderer hides: style="display:none", hidden attribute, font-size:0, color:white/#fff, etc.;
 * <details> content is NOT hidden). Every finding gets phrase hits + rate().
 * view: { kind: 'text', text, marks, syntax }. aiText: the full text split into visible/hidden segments in order.
 * coverage: unicode + phrases + md-source (markdown only).
 */
export function scanTextLike(text: string, syntax: 'plain' | 'markdown'): PartialScan {
  const markdown = syntax === 'markdown';
  const idFactory = makeIdFactory(markdown ? 'md' : 'txt');
  // Markdown renderers decode numeric character references (&#917577; is a tag character once rendered).
  const unicode = (markdown ? scanUnicodeWithRefs : scanUnicode)(text, {
    idFactory,
    part: PART,
    withLineColumn: true,
  });
  const lines = new LineIndex(text);
  const constructs = markdown ? findMarkdownConstructs(text) : [];
  const mdFindings = constructs.map((c) => constructFinding(text, c, idFactory(), lines));
  if (markdown) {
    // A value is left out only when it is whole in a construct, which was judged with it. A small construct inside the
    // value says nothing about the rest. Both lists are in source order and constructs do not overlap: one pass is enough.
    let next = 0;
    const covered = (a: MdAttribute): boolean => {
      while ((constructs[next]?.end ?? Number.POSITIVE_INFINITY) <= a.start) next++;
      const c = constructs[next];
      return c !== undefined && c.start <= a.start && a.end <= c.end;
    };
    for (const a of findMarkdownAttributes(text)) {
      if (covered(a)) continue;
      const f = attributeFinding(a, idFactory, lines);
      if (f) mdFindings.push(f);
    }
  }
  const findings = [...unicode, ...mdFindings].sort(
    (a, b) => (a.location.offset ?? 0) - (b.location.offset ?? 0),
  );

  const marks: TextMark[] = [];
  const hidden: HiddenRange[] = [];
  for (const f of unicode) {
    const start = f.location.offset ?? 0;
    const end = start + (f.location.length ?? 0);
    marks.push({ start, end, findingIds: [f.id], kind: 'invisible-chars' });
    append(hidden, unicodeHiddenRanges(text, f, start, end));
  }
  for (const f of mdFindings) {
    const start = f.location.offset ?? 0;
    const end = start + (f.location.length ?? 0);
    marks.push({ start, end, findingIds: [f.id], kind: 'hidden' });
    hidden.push({ start, end, id: f.id });
  }
  marks.sort((a, b) => a.start - b.start || b.end - a.end);

  const coverage: CoverageEntry[] = [
    { check: 'unicode', status: 'done' },
    { check: 'phrases', status: 'done' },
  ];
  if (markdown) coverage.push({ check: 'md-source', status: 'done' });

  return {
    kind: markdown ? 'md' : 'txt',
    findings,
    aiText: segment(text, hidden),
    coverage,
    view: { kind: 'text', text, marks, syntax },
  };
}

/**
 * Characters only a machine reads for a Unicode finding: the whole run, except for bidi spans (only the
 * controls are invisible; the reordered text is on screen) and legitimate IVS (part of the visible glyph).
 */
function unicodeHiddenRanges(text: string, f: Finding, start: number, end: number): HiddenRange[] {
  if (f.technique === 'ivs-legit') return [];
  if (f.technique !== 'bidi-control') return [{ start, end, id: f.id }];
  const ranges: HiddenRange[] = [];
  for (let i = start; i < end; i++) {
    const c = text.charCodeAt(i);
    if (classify(c) === 'bidi' || isBidiMark(c)) ranges.push({ start: i, end: i + 1, id: f.id });
  }
  return ranges;
}

const CONSTRUCT_RULES: Record<
  MdConstruct['kind'],
  { technique: 'md-comment' | 'md-hidden-html'; hiddenness: Hiddenness }
> = {
  comment: { technique: 'md-comment', hiddenness: 'possible' },
  'ref-comment': { technique: 'md-comment', hiddenness: 'possible' },
  'hidden-html': { technique: 'md-hidden-html', hiddenness: 'likely' },
};

function constructFinding(text: string, c: MdConstruct, id: string, lines: LineIndex): Finding {
  const { technique, hiddenness } = CONSTRUCT_RULES[c.kind];
  const phraseHits = matchPhrases(c.payload);
  const rating = rate({
    technique,
    hiddenness,
    phraseHits,
    textLength: nonSpaceLength(stripInvisible(c.payload)),
    text: c.payload,
  });
  const evidence: Evidence[] =
    c.kind === 'hidden-html'
      ? c.reasons.map((r) => ({
          method: 'computed-style',
          metrics: { property: r.property, value: r.value },
        }))
      : [
          {
            method: 'source',
            metrics: { construct: c.kind === 'comment' ? 'md-comment' : 'md-ref-comment' },
          },
        ];
  return {
    id,
    technique,
    severity: rating.severity,
    hiddenness,
    score: rating.score,
    location: { part: PART, offset: c.start, length: c.end - c.start, ...lines.at(c.start) },
    text: text.slice(c.start, c.end),
    evidence,
    phraseHits,
    notes: rating.notes,
  };
}

/**
 * An unrendered value (alt text, a link title, front matter …) as 'metadata', hiddenness 'possible' — reported
 * only when it reads as an instruction or is unusually long, so ordinary alt text and titles stay quiet.
 */
function attributeFinding(
  a: MdAttribute,
  idFactory: () => string,
  lines: LineIndex,
): Finding | null {
  const phraseHits = matchPhrases(a.value);
  const textLength = nonSpaceLength(stripInvisible(a.value));
  if (phraseHits.length === 0 && textLength <= LONG_ATTRIBUTE) return null;
  const rating = rate({ technique: 'metadata', hiddenness: 'possible', phraseHits, textLength });
  return {
    id: idFactory(),
    technique: 'metadata',
    severity: rating.severity,
    hiddenness: 'possible',
    score: rating.score,
    location: { part: PART, offset: a.start, length: a.end - a.start, ...lines.at(a.start) },
    text: a.value,
    evidence: [{ method: 'source', metrics: { construct: 'md-attribute', field: a.field } }],
    phraseHits,
    notes: rating.notes,
  };
}

/**
 * Splits text into ordered segments at every hidden-range boundary. A segment is hidden when at least one
 * finding covers it; adjacent pieces covered by the same findings are merged.
 */
function segment(text: string, ranges: readonly HiddenRange[]): AiTextSegment[] {
  const events = new Map<number, { open: string[]; close: string[] }>();
  const at = (pos: number) => {
    let e = events.get(pos);
    if (!e) {
      e = { open: [], close: [] };
      events.set(pos, e);
    }
    return e;
  };
  for (const r of ranges) {
    if (r.end <= r.start) continue;
    at(r.start).open.push(r.id);
    at(r.end).close.push(r.id);
  }
  const cuts = [...new Set([0, text.length, ...events.keys()])].sort((a, b) => a - b);
  const active = new Map<string, number>();
  const segments: AiTextSegment[] = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    const pos = cuts[k] ?? 0;
    const next = cuts[k + 1] ?? text.length;
    const e = events.get(pos);
    for (const id of e?.close ?? []) {
      const n = (active.get(id) ?? 0) - 1;
      if (n > 0) active.set(id, n);
      else active.delete(id);
    }
    for (const id of e?.open ?? []) active.set(id, (active.get(id) ?? 0) + 1);
    if (next <= pos) continue;
    const ids = [...active.keys()];
    const prev = segments.at(-1);
    if (prev && sameIds(prev.findingIds, ids)) prev.text += text.slice(pos, next);
    else
      segments.push({
        text: text.slice(pos, next),
        hidden: ids.length > 0,
        findingIds: ids,
        part: PART,
      });
  }
  return segments;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}
