import type { PartialScan } from '../types';

/**
 * Plain text and Markdown. Runs scanUnicode over the whole text (withLineColumn), and for Markdown also finds
 * md-comment (<!-- ... --> and reference-style comments like [//]: # (...)) and md-hidden-html
 * (inline HTML a renderer hides: style="display:none", hidden attribute, font-size:0, color:white/#fff, etc.;
 * <details> content is NOT hidden). Every finding gets phrase hits + rate().
 * view: { kind: 'text', text, marks, syntax }. aiText: the full text split into visible/hidden segments in order.
 * coverage: unicode + phrases + md-source (markdown only).
 */
export function scanTextLike(text: string, syntax: 'plain' | 'markdown'): PartialScan {
  throw new Error('not implemented');
}
