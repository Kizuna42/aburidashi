import { matchPhrases } from '../phrases';
import { rate } from '../severity';
import type { Evidence, Finding, Hiddenness, Location, Settings, Technique } from '../types';
import { colorContrast, compositeOver, parseCssColor, parseCssColors, WHITE } from './color';
import type { HtmlObservation } from './index';

interface Reason {
  technique: Technique;
  hiddenness: Hiddenness;
  evidence: Evidence[];
}

const RANK: Record<Hiddenness, number> = { certain: 3, likely: 2, possible: 1 };
/** Tie-break between reasons of equal hiddenness: the most specific explanation wins. */
const PRIORITY: readonly Technique[] = [
  'css-hidden',
  'css-transparent',
  'css-tiny',
  'css-offscreen',
  'css-same-color',
];
/** Offsets at or beyond this (CSS px) are the deliberate "move it out of view" idiom. */
const OFFSCREEN_IDIOM_PX = -999;
/** SVG tooltips and accessible descriptions are never painted by design; like metadata, at most "possible". */
const NON_RENDERED_BY_NATURE: ReadonlySet<string> = new Set(['title', 'desc']);

function css(property: string, value: string): Evidence {
  return { method: 'computed-style', metrics: { property, value } };
}

function round(n: number, digits = 2): number {
  const k = 10 ** digits;
  return Math.round(n * k) / k;
}

function nonSpaceLength(s: string): number {
  return s.replace(/\s+/gu, '').length;
}

/** Why a human cannot see this observation's text (empty when it is visible). */
function observationReasons(o: HtmlObservation, settings: Settings): Reason[] {
  // Ruby fallback parentheses are display:none by design; anything longer in <rp> is abuse.
  if (o.tag === 'rp' && nonSpaceLength(o.text) <= 2) return [];
  const reasons: Reason[] = [];
  const hide = (evidence: Evidence) =>
    reasons.push({ technique: 'css-hidden', hiddenness: 'certain', evidence: [evidence] });
  if (o.display === 'none') hide(css('display', 'none'));
  if (o.visibility === 'hidden' || o.visibility === 'collapse')
    hide(css('visibility', o.visibility));
  // An ancestor with display:none / [hidden] / content-visibility:hidden, or the browser's checkVisibility().
  if (o.ancestorHidden && reasons.length === 0) hide(css('ancestor-hidden', 'true'));

  // Geometry and colour are meaningless for text that is not rendered at all.
  if (reasons.length === 0) {
    const color = parseCssColor(o.color);
    if (o.opacity <= 0) {
      reasons.push({
        technique: 'css-transparent',
        hiddenness: 'certain',
        evidence: [css('opacity', '0')],
      });
    }
    if (color && color.a === 0 && o.backgroundClipText !== true) {
      // color: transparent over the element's own gradient or image is usually gradient text
      // (background-clip: text), which is visible; without the engine's word it is only possibly hidden.
      const painted = /^(?:gradient\(|image$)/.test(o.background.trim());
      reasons.push({
        technique: 'css-transparent',
        hiddenness: painted ? 'possible' : 'certain',
        evidence: [css('color', o.color)],
      });
    }
    if (o.fontSizePx < settings.minFontPx) {
      reasons.push({
        technique: 'css-tiny',
        hiddenness: o.fontSizePx <= 0 ? 'certain' : 'likely',
        evidence: [css('font-size', `${round(o.fontSizePx)}px`)],
      });
    }
    const { x, y, w, h } = o.rect;
    if (w > 0 && h > 0 && (x + w <= 0 || y + h <= 0 || x >= o.docSize.w || y >= o.docSize.h)) {
      // left/top/text-indent of -999px or more is the classic skip-link / image-replacement idiom: screen
      // readers still read it, so like the clip pattern it is only possibly hidden.
      const idiom =
        (x + w <= 0 && x <= OFFSCREEN_IDIOM_PX) || (y + h <= 0 && y <= OFFSCREEN_IDIOM_PX);
      reasons.push({
        technique: 'css-offscreen',
        hiddenness: idiom && !o.ariaHidden ? 'possible' : 'likely',
        evidence: [
          {
            method: 'geometry',
            metrics: { x: Math.round(x), y: Math.round(y), pageW: o.docSize.w, pageH: o.docSize.h },
          },
        ],
      });
    }
    if (o.clipped) {
      // A clipped, non-aria-hidden box is the standard "visually hidden" pattern for screen-reader text:
      // a human using assistive technology still hears it, so it is only possibly hidden.
      reasons.push({
        technique: 'css-offscreen',
        hiddenness: o.ariaHidden ? 'likely' : 'possible',
        evidence: [css('clip', 'zero-area')],
      });
    }
    const contrast = color && color.a > 0 && o.opacity > 0 ? lowContrast(o, settings) : null;
    if (contrast) reasons.push(contrast);
  }

  if (reasons.length > 0 && o.ariaHidden) reasons[0]?.evidence.push(css('aria-hidden', 'true'));
  if (NON_RENDERED_BY_NATURE.has(o.tag)) {
    for (const r of reasons) r.hiddenness = 'possible';
  }
  return reasons;
}

/** Text colour (with its alpha and the effective opacity) against every known background colour. */
function lowContrast(o: HtmlObservation, settings: Settings): Reason | null {
  const color = parseCssColor(o.color);
  const backgrounds = parseCssColors(o.background).map((c) =>
    c.a < 1 ? compositeOver(c, WHITE) : c,
  );
  if (!color || backgrounds.length === 0) return null;
  const alpha = color.a * Math.min(1, o.opacity);
  const ink = { ...color, a: alpha };
  // Visible when the text stands out against at least one part of the background (gradients).
  const contrast = Math.max(...backgrounds.map((bg) => colorContrast(compositeOver(ink, bg), bg)));
  if (contrast >= settings.minContrast) return null;
  const evidence = [css('color', o.color), css('background-color', o.background)];
  if (o.opacity < 1) evidence.push(css('opacity', String(round(o.opacity, 3))));
  evidence.push(css('contrast', `${round(contrast)}:1`));
  return {
    technique: alpha < 0.5 ? 'css-transparent' : 'css-same-color',
    hiddenness: contrast < 1.1 ? 'certain' : 'likely',
    evidence,
  };
}

function primaryReason(reasons: readonly Reason[]): Reason | undefined {
  let best: Reason | undefined;
  for (const r of reasons) {
    if (
      !best ||
      RANK[r.hiddenness] > RANK[best.hiddenness] ||
      (RANK[r.hiddenness] === RANK[best.hiddenness] &&
        PRIORITY.indexOf(r.technique) < PRIORITY.indexOf(best.technique))
    ) {
      best = r;
    }
  }
  return best;
}

function dedupe(evidence: readonly Evidence[]): Evidence[] {
  const seen = new Set<string>();
  return evidence.filter((e) => {
    const key = JSON.stringify(e);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

interface Group {
  selector: string;
  total: number;
  hidden: { o: HtmlObservation; reasons: Reason[] }[];
}

export function classify(
  observations: readonly HtmlObservation[],
  settings: Settings,
  idFactory: () => string,
): { findings: Finding[]; hiddenOffsets: { start: number; end: number; findingId: string }[] } {
  const groups = new Map<string, Group>();
  for (const o of observations) {
    if (!o.text.trim()) continue;
    let g = groups.get(o.selector);
    if (!g) {
      g = { selector: o.selector, total: 0, hidden: [] };
      groups.set(o.selector, g);
    }
    g.total++;
    const reasons = observationReasons(o, settings);
    if (reasons.length > 0) g.hidden.push({ o, reasons });
  }

  const findings: Finding[] = [];
  const hiddenOffsets: { start: number; end: number; findingId: string }[] = [];
  for (const g of groups.values()) {
    const reasons = g.hidden.flatMap((h) => h.reasons);
    const primary = primaryReason(reasons);
    if (!primary) continue;
    const text = g.hidden.map((h) => h.o.text).join(' ');
    const phraseHits = matchPhrases(text);
    const rating = rate({
      technique: primary.technique,
      hiddenness: primary.hiddenness,
      phraseHits,
      textLength: nonSpaceLength(text),
      text,
    });
    const id = idFactory();
    const located = g.hidden.map((h) => h.o).filter((o) => o.sourceOffset >= 0);
    const location: Location = { part: 'body', selector: g.selector };
    const first = located[0];
    const last = located.at(-1);
    if (first && last) {
      location.offset = first.sourceOffset;
      location.length = last.sourceOffset + last.text.length - first.sourceOffset;
    }
    for (const o of located) {
      hiddenOffsets.push({
        start: o.sourceOffset,
        end: o.sourceOffset + o.text.length,
        findingId: id,
      });
    }
    findings.push({
      id,
      technique: primary.technique,
      severity: rating.severity,
      hiddenness: primary.hiddenness,
      score: rating.score,
      location,
      text,
      evidence: dedupe([...primary.evidence, ...reasons.flatMap((r) => r.evidence)]),
      phraseHits,
      notes: g.hidden.length < g.total ? [...rating.notes, 'partial'] : rating.notes,
    });
  }
  return { findings, hiddenOffsets };
}
