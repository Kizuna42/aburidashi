import type { AiTextSegment, Finding, Settings, TextMark } from '../types';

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
}

/** Turns observations into findings (css-hidden, css-offscreen, css-transparent, css-tiny, css-same-color, aria-hidden). */
export function classifyHtmlObservations(
  observations: readonly HtmlObservation[],
  settings: Settings,
  idFactory: () => string,
): { findings: Finding[]; hiddenOffsets: { start: number; end: number; findingId: string }[] } {
  throw new Error('not implemented');
}

/** Source-level HTML checks without a DOM: comments, <template>, <noscript>, <meta name=description|keywords>, plus scanUnicode. */
export function scanHtmlSource(
  html: string,
  idFactory: () => string,
): { findings: Finding[]; marks: TextMark[] } {
  throw new Error('not implemented');
}

/** Builds aiText for HTML: visible and hidden text in document order. hiddenIds: selector → finding ids. */
export function htmlAiText(
  observations: readonly HtmlObservation[],
  hiddenIds: ReadonlyMap<string, string[]>,
): AiTextSegment[] {
  throw new Error('not implemented');
}
