import {
  type AiTextSegment,
  type CoverageEntry,
  classifyHtmlObservations,
  contrastRatio,
  type Finding,
  type HtmlObservation,
  htmlAiText,
  lineColumnAt,
  makeIdFactory,
  type PartialScan,
  relativeLuminance,
  type Settings,
  scanHtmlSource,
  type TextMark,
} from '@aburidashi/core';

/** Layout viewport of the sandbox: a typical desktop window. */
const VIEW_W = 1280;
const VIEW_H = 800;
const LOAD_TIMEOUT_MS = 3000;
const MAX_TEXT_NODES = 20_000;
const MAX_HIT_TESTS = 2_000;
/** A text box showing less than this fraction of its area through clips counts as clipped. */
const MIN_VISIBLE_FRACTION = 0.05;
/** Yield to the UI thread after this much uninterrupted work. */
const SLICE_MS = 24;

/**
 * Defence in depth on top of the inherited page CSP: relative URLs in a srcdoc document resolve against
 * the app's origin, so even same-origin loads are refused. Inline styles must apply to see the page.
 */
const SANDBOX_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; " +
  "media-src data: blob:; base-uri 'none'; form-action 'none'";

/** Text inside these is checked at source level (scanHtmlSource), never as rendered text. */
const SOURCE_ONLY = 'script, style, noscript, template, head';

const SOURCE_TECHNIQUES: ReadonlySet<Finding['technique']> = new Set([
  'html-comment',
  'html-nonrendered',
  'metadata',
]);

/** Invisible code points that scanUnicode reports; used to carve smuggled runs out of visible text. */
const INVISIBLE_RUN =
  /(?:[\u{AD}\u{200B}-\u{200F}\u{202A}-\u{202E}\u{2060}-\u{2064}\u{2066}-\u{2069}\u{FEFF}\u{E0000}-\u{E007F}]|[\u{FE00}-\u{FE0F}]|[\u{E0100}-\u{E01EF}])+/gu;
/** In source text, a character may be written as an entity and whitespace may be reflowed. */
const SOURCE_SPACE = String.raw`(?:\s|&[#\w]+;?)+`;
const SOURCE_ENTITY = String.raw`&[#\w]+;?`;
/** Long texts are located by their prefix only. */
const LOCATE_PREFIX = 200;
/** How far past the previous match the entity-tolerant search looks (keeps the scan linear). */
const FUZZY_WINDOW = 64 * 1024;

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const TRANSPARENT: Rgba = { r: 0, g: 0, b: 0, a: 0 };

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface TextItem {
  node: Text;
  /** Text box in document coordinates. */
  rect: Box;
  /** Element that owns the text (selector, tag). */
  el: Element;
  /** Element whose box the text is painted in: form controls render their text in their own box. */
  box: Element;
  obs: HtmlObservation;
}

export async function scanHtml(
  html: string,
  opts: { settings: Settings; signal?: AbortSignal },
): Promise<PartialScan> {
  const { signal } = opts;
  signal?.throwIfAborted();
  const ids = makeIdFactory('html');
  const source = scanHtmlSource(html, ids);
  const rendered = await observe(html, opts.settings.minContrast, signal);
  const styled = classifyHtmlObservations(rendered.observations, opts.settings, ids);

  // Exact source spans (entities and whitespace can make them longer than the DOM text).
  const spanEnd = new Map<number, number>();
  for (const o of rendered.observations) {
    const end = rendered.spans.get(o);
    if (end !== undefined) spanEnd.set(o.sourceOffset, end);
  }
  const hiddenMarks: TextMark[] = styled.hiddenOffsets.map((h) => ({
    start: h.start,
    end: spanEnd.get(h.start) ?? h.end,
    findingIds: [h.findingId],
    kind: 'hidden',
  }));
  for (const f of styled.findings) {
    const offset = f.location.offset;
    if (offset === undefined) continue;
    const ends = hiddenMarks.filter((m) => m.findingIds[0] === f.id).map((m) => m.end);
    if (ends.length > 0) f.location.length = Math.max(...ends) - offset;
    Object.assign(f.location, lineColumnAt(html, offset));
  }

  const hiddenIds = new Map<string, string[]>();
  for (const f of styled.findings) {
    if (f.location.selector) hiddenIds.set(f.location.selector, [f.id]);
  }
  const aiText = carveInvisibleRuns(
    interleave(rendered.observations, hiddenIds, source.findings),
    source.findings,
  );

  const coverage: CoverageEntry[] = [
    rendered.detail
      ? { check: 'html-computed-style', status: 'partial', detail: rendered.detail }
      : { check: 'html-computed-style', status: 'done' },
    { check: 'html-source', status: 'done' },
    { check: 'unicode', status: 'done' },
    { check: 'phrases', status: 'done' },
  ];
  return {
    kind: 'html',
    findings: [...source.findings, ...styled.findings],
    aiText,
    coverage,
    view: {
      kind: 'text',
      syntax: 'html',
      text: html,
      marks: [...source.marks, ...hiddenMarks].sort((a, b) => a.start - b.start || b.end - a.end),
    },
  };
}

/** Renders the HTML in a script-less sandboxed iframe and observes every text node of the body. */
async function observe(
  html: string,
  minContrast: number,
  signal: AbortSignal | undefined,
): Promise<{
  observations: HtmlObservation[];
  spans: Map<HtmlObservation, number>;
  detail?: string;
}> {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.inert = true;
  // Off-screen but fully rendered: visibility/opacity on the host would leak into computed styles.
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${VIEW_W}px;height:${VIEW_H}px;overflow:hidden;pointer-events:none`;
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.title = 'Aburidashi HTML sandbox';
  frame.tabIndex = -1;
  // A fixed preferred colour scheme keeps the canvas colour independent of the user's OS setting.
  frame.style.cssText = `width:${VIEW_W}px;height:${VIEW_H}px;border:0;color-scheme:light`;
  frame.srcdoc = isolate(html);
  host.append(frame);
  const loaded = waitForLoad(frame, signal);
  document.body.append(host);
  try {
    const complete = await loaded;
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win || !doc.body) {
      return { observations: [], spans: new Map(), detail: 'document did not render' };
    }
    const result = await collect(doc, win, html, minContrast, signal);
    const detail = [
      complete ? '' : 'load timed out',
      result.truncated ? `first ${MAX_TEXT_NODES} text nodes` : '',
    ]
      .filter(Boolean)
      .join('; ');
    return detail ? { ...result, detail } : result;
  } finally {
    host.remove();
  }
}

/** Puts a CSP meta first in <head> without changing the document's mode (it goes after the doctype). */
function isolate(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">`;
  const body = html.replace(/^\u{FEFF}/u, '');
  const doctype = /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(body);
  const at = doctype ? doctype[0].length : 0;
  return body.slice(0, at) + meta + body.slice(at);
}

/** Resolves true on load of the srcdoc document, false after the timeout; rejects on abort. */
function waitForLoad(frame: HTMLIFrameElement, signal: AbortSignal | undefined): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      frame.removeEventListener('load', onLoad);
      signal?.removeEventListener('abort', onAbort);
      resolve(ok);
    };
    const onLoad = () => {
      if (frame.contentDocument?.URL === 'about:srcdoc') finish(true);
    };
    const onAbort = () => {
      clearTimeout(timer);
      frame.removeEventListener('load', onLoad);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => finish(false), LOAD_TIMEOUT_MS);
    frame.addEventListener('load', onLoad);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function collect(
  doc: Document,
  win: Window,
  html: string,
  minContrast: number,
  signal: AbortSignal | undefined,
): Promise<{
  observations: HtmlObservation[];
  spans: Map<HtmlObservation, number>;
  truncated: boolean;
}> {
  const body = doc.body;
  // Collapsed content is one click away for a human reader, so it counts as visible.
  for (const d of doc.querySelectorAll('details:not([open])')) d.setAttribute('open', '');
  for (const el of doc.querySelectorAll('[hidden="until-found" i]')) el.removeAttribute('hidden');

  const page = new PageModel(doc, win);
  const locator = new SourceLocator(html);
  const scroller = doc.scrollingElement ?? doc.documentElement;
  const docSize = { w: scroller.scrollWidth, h: scroller.scrollHeight };
  const items: TextItem[] = [];
  const spans = new Map<HtmlObservation, number>();
  const yielder = new Yielder(signal);

  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let truncated = false;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const raw = n.nodeValue ?? '';
    const el = n.parentElement;
    if (!/\S/.test(raw) || !el || el.closest(SOURCE_ONLY)) continue;
    if (items.length >= MAX_TEXT_NODES) {
      truncated = true;
      break;
    }
    const text = raw.trim();
    // Form controls paint their text inside their own box; the text node itself has no layout.
    const control = el.closest('select, textarea');
    const box = control ?? el;
    const info = page.element(el, box);
    const rect = control ? page.boxRect(control) : page.textRect(n as Text);
    const span = locator.locate(text);
    const obs: HtmlObservation = {
      selector: info.selector,
      tag: el.localName,
      text,
      sourceOffset: span ? span.start : -1,
      display: info.display,
      visibility: info.visibility,
      opacity: info.opacity,
      fontSizePx: info.fontSizePx,
      color: info.color,
      background: '',
      rect: { x: rect.left, y: rect.top, w: rect.right - rect.left, h: rect.bottom - rect.top },
      docSize,
      clipped: !info.hidden && page.clipped(box, rect),
      ariaHidden: info.ariaHidden,
      ancestorHidden: info.hidden,
    };
    if (span) spans.set(obs, span.end);
    items.push({ node: n as Text, rect, el, box, obs });
    await yielder.maybe();
  }

  // Backgrounds come from the ancestor chain; a hit test (costly) settles the cases where painting
  // order matters: text that would be flagged, and text over a positioned box that is not an ancestor.
  const backdrops = page.backdrops();
  let hitTests = 0;
  for (const item of items) {
    const { obs } = item;
    const below = page.ancestorColors(item.box);
    let background = describeColors(below);
    const renderable = !obs.ancestorHidden && !obs.clipped && obs.rect.w > 0 && obs.rect.h > 0;
    if (
      renderable &&
      hitTests < MAX_HIT_TESTS &&
      (page.lowContrast(obs, below, minContrast) ||
        backdrops.some((b) => !b.el.contains(item.box) && intersect(b.box, item.rect)))
    ) {
      hitTests++;
      background = page.backgroundAtText(item) ?? background;
    }
    obs.background = background;
    await yielder.maybe();
  }
  return { observations: items.map((i) => i.obs), spans, truncated };
}

class Yielder {
  private last = performance.now();
  constructor(private readonly signal: AbortSignal | undefined) {}
  async maybe(): Promise<void> {
    if (performance.now() - this.last < SLICE_MS) return;
    await new Promise((r) => setTimeout(r, 0));
    this.signal?.throwIfAborted();
    this.last = performance.now();
  }
}

interface ElementInfo {
  selector: string;
  display: string;
  visibility: string;
  opacity: number;
  fontSizePx: number;
  color: string;
  hidden: boolean;
  ariaHidden: boolean;
}

/**
 * Computed-style and geometry queries on the sandboxed document, memoised per element. Exported for
 * the unit tests of the background logic.
 */
export class PageModel {
  private readonly styles = new Map<Element, CSSStyleDeclaration>();
  private readonly selectors = new Map<Element, string>();
  private readonly siblings = new Map<Element, { index: number; count: number }>();
  private readonly opacities = new Map<Element, number>();
  private readonly hiddenFlags = new Map<Element, boolean>();
  private readonly infos = new Map<Element, ElementInfo>();
  private readonly colors = new ColorParser();
  private canvasColors: Rgba[] | null | undefined;

  constructor(
    private readonly doc: Document,
    private readonly win: Window,
  ) {}

  style(el: Element): CSSStyleDeclaration {
    let s = this.styles.get(el);
    if (!s) {
      s = this.win.getComputedStyle(el);
      this.styles.set(el, s);
    }
    return s;
  }

  element(el: Element, box: Element): ElementInfo {
    let info = this.infos.get(el);
    if (info) return info;
    const s = this.style(box);
    const text = this.style(el);
    info = {
      selector: this.selector(el),
      display: s.display,
      visibility: s.visibility,
      opacity: this.opacity(box),
      fontSizePx: Number.parseFloat(text.fontSize) || 0,
      color: formatColor(this.colors.parse(text.color) ?? { r: 0, g: 0, b: 0, a: 1 }),
      hidden: this.hidden(box) || !this.rendered(box),
      ariaHidden: el.closest('[aria-hidden="true" i]') !== null,
    };
    this.infos.set(el, info);
    return info;
  }

  /** Full path from <body> with ids and :nth-of-type, so nesting stays visible in the string. */
  selector(el: Element): string {
    const cached = this.selectors.get(el);
    if (cached) return cached;
    const parent = el.parentElement;
    let seg = el.localName;
    if (el.id) seg += `#${CSS.escape(el.id)}`;
    if (parent && el !== this.doc.body) {
      const { index, count } = this.ofType(el, parent);
      if (count > 1) seg += `:nth-of-type(${index})`;
    }
    const sel = parent && el !== this.doc.body ? `${this.selector(parent)} > ${seg}` : seg;
    this.selectors.set(el, sel);
    return sel;
  }

  /** Position among same-type siblings, computed once per parent. */
  private ofType(el: Element, parent: Element): { index: number; count: number } {
    const cached = this.siblings.get(el);
    if (cached) return cached;
    const counts = new Map<string, number>();
    const order: [Element, number][] = [];
    for (const c of parent.children) {
      const n = (counts.get(c.localName) ?? 0) + 1;
      counts.set(c.localName, n);
      order.push([c, n]);
    }
    for (const [c, index] of order) {
      this.siblings.set(c, { index, count: counts.get(c.localName) ?? index });
    }
    return this.siblings.get(el) ?? { index: 1, count: 1 };
  }

  private opacity(el: Element): number {
    const cached = this.opacities.get(el);
    if (cached !== undefined) return cached;
    const own = Number.parseFloat(this.style(el).opacity);
    const value =
      (Number.isFinite(own) ? own : 1) * (el.parentElement ? this.opacity(el.parentElement) : 1);
    this.opacities.set(el, value);
    return value;
  }

  /** display:none or content-visibility:hidden on the element or any ancestor. */
  private hidden(el: Element): boolean {
    const cached = this.hiddenFlags.get(el);
    if (cached !== undefined) return cached;
    const s = this.style(el);
    const value =
      s.display === 'none' ||
      s.contentVisibility === 'hidden' ||
      (el.parentElement ? this.hidden(el.parentElement) : false);
    this.hiddenFlags.set(el, value);
    return value;
  }

  /** The browser's own verdict; display:contents elements have no box, so their nearest box decides. */
  private rendered(el: Element): boolean {
    let target: Element | null = el;
    while (target && this.style(target).display === 'contents') target = target.parentElement;
    return !target || typeof target.checkVisibility !== 'function' || target.checkVisibility();
  }

  textRect(node: Text): Box {
    const range = this.doc.createRange();
    range.selectNodeContents(node);
    return this.toDoc(range.getBoundingClientRect());
  }

  boxRect(el: Element): Box {
    return this.toDoc(el.getBoundingClientRect());
  }

  private toDoc(r: DOMRect): Box {
    const sx = this.win.scrollX;
    const sy = this.win.scrollY;
    return { left: r.left + sx, top: r.top + sy, right: r.right + sx, bottom: r.bottom + sy };
  }

  /**
   * True when (almost) none of the text box survives the clips on its way up: overflow:hidden/clip
   * containers (respecting containing blocks of positioned elements), the clip property and empty
   * clip-path shapes. A rendered text with an empty box (transform: scale(0)) is clipped too.
   */
  clipped(el: Element, text: Box): boolean {
    const area = boxArea(text);
    if (area === 0) return true;
    let visible: Box | null = text;
    let escapeToPositioned = false;
    let escapeAll = false;
    for (let e: Element | null = el; e && visible; e = e.parentElement) {
      const s = this.style(e);
      const isRoot = e === this.doc.documentElement || e === this.doc.body;
      const contains = e === el || !(escapeAll || (escapeToPositioned && s.position === 'static'));
      if (contains && !isRoot) {
        const ox = s.overflowX === 'hidden' || s.overflowX === 'clip';
        const oy = s.overflowY === 'hidden' || s.overflowY === 'clip';
        if ((ox || oy) && !/^(?:inline|contents)$/.test(s.display)) {
          const r = this.boxRect(e);
          const left = r.left + e.clientLeft;
          const top = r.top + e.clientTop;
          visible = intersect(visible, {
            left: ox ? left : Number.NEGATIVE_INFINITY,
            right: ox ? left + e.clientWidth : Number.POSITIVE_INFINITY,
            top: oy ? top : Number.NEGATIVE_INFINITY,
            bottom: oy ? top + e.clientHeight : Number.POSITIVE_INFINITY,
          });
        }
      }
      if (
        visible &&
        (s.position === 'absolute' || s.position === 'fixed') &&
        s.clip.startsWith('rect(')
      ) {
        visible = intersect(visible, clipRect(s.clip, this.boxRect(e)));
      }
      if (visible && s.clipPath !== 'none' && emptyClipPath(s.clipPath, this.boxRect(e)))
        visible = null;
      if (escapeToPositioned && s.position !== 'static') escapeToPositioned = false;
      if (s.position === 'absolute') escapeToPositioned = true;
      if (s.position === 'fixed') escapeAll = true;
    }
    return !visible || boxArea(visible) / area < MIN_VISIBLE_FRACTION;
  }

  /**
   * Background under the text from a hit test: the elements painted below the text's own element at
   * a point inside its first line. Catches positioned backdrops that are not ancestors. Scrolls the
   * sandbox when the point is outside the viewport; null when the element is not hit-testable.
   */
  backgroundAtText(item: TextItem): string | null {
    const range = this.doc.createRange();
    range.selectNodeContents(item.node);
    let first = firstRect(range);
    if (!first) return null;
    const cx = first.left + first.width / 2;
    const cy = first.top + Math.min(first.height / 2, 8);
    if (cx < 0 || cy < 0 || cx >= VIEW_W || cy >= VIEW_H) {
      this.win.scrollTo({
        left: Math.max(0, cx + this.win.scrollX - VIEW_W / 2),
        top: Math.max(0, cy + this.win.scrollY - 100),
        behavior: 'instant',
      });
      first = firstRect(range);
      if (!first) return null;
    }
    const x = first.left + first.width / 2;
    const y = first.top + Math.min(first.height / 2, 8);
    if (x < 0 || y < 0 || x >= VIEW_W || y >= VIEW_H) return null;
    let own: Element | null = item.box;
    while (own && this.style(own).display === 'contents') own = own.parentElement;
    const stack = this.doc.elementsFromPoint(x, y);
    const at = own ? stack.indexOf(own) : -1;
    return at < 0 ? null : describeColors(this.colorsUnder(stack.slice(at)));
  }

  ancestorColors(el: Element): Rgba[] | null {
    const chain: Element[] = [];
    for (let e: Element | null = el; e; e = e.parentElement) chain.push(e);
    return this.colorsUnder(chain);
  }

  /**
   * Colours under the text, from its own box downwards in paint order; null for images. Only the
   * layers above the topmost opaque background matter; without one, the canvas is the bottom layer.
   */
  private colorsUnder(chain: Element[]): Rgba[] | null {
    const layers = chain.filter((e) => !this.paintsCanvas(e));
    const opaque = layers.findIndex((e) => this.background(e).color.a >= 1);
    let colors = opaque < 0 ? this.canvas() : null;
    const top = opaque < 0 ? layers.length : opaque + 1;
    for (const e of layers.slice(0, top).reverse()) colors = this.paint(e, colors);
    return colors;
  }

  /** True when the text (with its alpha and opacity) does not stand out against any of the colours. */
  lowContrast(obs: HtmlObservation, below: Rgba[] | null, minContrast: number): boolean {
    const color = this.colors.parse(obs.color);
    if (!color || !below || below.length === 0) return false;
    const ink = { ...color, a: color.a * obs.opacity };
    return below.every((bg) => contrast(over(ink, bg), bg) < minContrast);
  }

  /** Positioned boxes that paint a background and so may sit under text that is not their content. */
  backdrops(): { el: Element; box: Box }[] {
    const out: { el: Element; box: Box }[] = [];
    for (const el of this.doc.body.querySelectorAll('*')) {
      const { position } = this.style(el);
      if (position !== 'absolute' && position !== 'fixed') continue;
      const { color, image } = this.background(el);
      if (image !== 'none' || color.a > 0) out.push({ el, box: this.boxRect(el) });
    }
    return out;
  }

  /**
   * The root element's background always paints the canvas; <body>'s does (it is propagated there,
   * leaving the body box unpainted) when the root has none.
   */
  private paintsCanvas(e: Element): boolean {
    const root = this.doc.documentElement;
    if (e === root) return true;
    if (e !== this.doc.body) return false;
    const { color, image } = this.background(root);
    return image === 'none' && color.a === 0;
  }

  private background(e: Element): { color: Rgba; image: string } {
    const s = this.style(e);
    return { color: this.colors.parse(s.backgroundColor) ?? TRANSPARENT, image: s.backgroundImage };
  }

  /** One element's background painted over `under`; null when pixels of an image show through. */
  private paint(e: Element, under: Rgba[] | null): Rgba[] | null {
    const { color, image } = this.background(e);
    let colors: Rgba[] | null;
    if (color.a >= 1) colors = [color];
    else colors = under && (color.a > 0 ? under.map((c) => over(color, c)) : under);
    return image === 'none' || !colors ? colors : this.gradientOver(image, colors);
  }

  /** Gradient stops composited over what lies beneath; null for images whose pixels are unknown. */
  private gradientOver(image: string, under: Rgba[]): Rgba[] | null {
    if (/url\(|image-set\(|cross-fade\(|element\(|paint\(/i.test(image)) return null;
    const stops = (image.match(/(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/gi) ?? [])
      .map((c) => this.colors.parse(c))
      .filter((c): c is Rgba => c !== null);
    if (stops.length === 0) return under;
    return stops.flatMap((stop) => under.map((u) => over(stop, u))).slice(0, 16);
  }

  /**
   * Canvas colours: the root's (or propagated body's) background over the UA canvas. Computed from the
   * painter alone, so it never depends on itself.
   */
  private canvas(): Rgba[] | null {
    if (this.canvasColors !== undefined) return this.canvasColors;
    const root = this.doc.documentElement;
    const scheme = `${this.style(root).colorScheme} ${
      this.doc.querySelector('meta[name="color-scheme" i]')?.getAttribute('content') ?? ''
    }`;
    const dark = /\bdark\b/.test(scheme) && !/\blight\b/.test(scheme);
    const ua: Rgba = dark ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
    const painter = this.paintsCanvas(this.doc.body) ? this.doc.body : root;
    this.canvasColors = this.paint(painter, [ua]);
    return this.canvasColors;
  }
}

/** Parses computed colours; non-sRGB spaces (oklch, lab, display-p3 …) are resolved by a 1×1 canvas. */
class ColorParser {
  private readonly cache = new Map<string, Rgba | null>();
  private ctx: CanvasRenderingContext2D | null | undefined;

  parse(css: string): Rgba | null {
    if (this.cache.has(css)) return this.cache.get(css) ?? null;
    const m =
      /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(css);
    let c: Rgba | null = null;
    if (m) {
      const alpha = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
      c = { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: alpha };
    } else if (CSS.supports('color', css)) {
      c = this.viaCanvas(css);
    }
    this.cache.set(css, c);
    return c;
  }

  private viaCanvas(css: string): Rgba | null {
    if (this.ctx === undefined) {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    const ctx = this.ctx;
    if (!ctx) return null;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b, a: a / 255 };
  }
}

function over(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a + bg.a * (1 - fg.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (f: number, b: number) => (f * fg.a + b * bg.a * (1 - fg.a)) / a;
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a };
}

function formatColor(c: Rgba): string {
  const [r, g, b] = [c.r, c.g, c.b].map((v) => Math.round(v));
  return c.a >= 1
    ? `rgb(${r}, ${g}, ${b})`
    : `rgba(${r}, ${g}, ${b}, ${Math.round(c.a * 1000) / 1000})`;
}

/** One colour as 'rgb(…)', several (gradient stops) as 'gradient(…)', unknown pixels as 'image'. */
function describeColors(colors: Rgba[] | null): string {
  if (!colors) return 'image';
  const unique = [...new Set(colors.map(formatColor))];
  return unique.length === 1
    ? (unique[0] ?? 'rgb(255, 255, 255)')
    : `gradient(${unique.join(', ')})`;
}

function contrast(a: Rgba, b: Rgba): number {
  return contrastRatio(relativeLuminance(a.r, a.g, a.b), relativeLuminance(b.r, b.g, b.b));
}

function firstRect(range: Range): DOMRect | undefined {
  return [...range.getClientRects()].find((r) => r.width > 0 && r.height > 0);
}

function boxArea(b: Box): number {
  return Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
}

function intersect(a: Box, b: Box): Box | null {
  const r = {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
  return r.right > r.left && r.bottom > r.top ? r : null;
}

/** Computed 'rect(t, r, b, l)' (px or auto) relative to the element's border box. */
function clipRect(clip: string, border: Box): Box {
  const parts = clip.slice(5, -1).split(/\s*,\s*|\s+/);
  const v = (i: number, auto: number) => {
    const p = parts[i];
    return p === undefined || p === 'auto' ? auto : Number.parseFloat(p);
  };
  const w = border.right - border.left;
  const h = border.bottom - border.top;
  return {
    top: border.top + v(0, 0),
    right: border.left + v(1, w),
    bottom: border.top + v(2, h),
    left: border.left + v(3, 0),
  };
}

/** Shapes that leave nothing visible: inset() eating the whole box, zero-radius circle()/ellipse(). */
function emptyClipPath(value: string, border: Box): boolean {
  const w = border.right - border.left;
  const h = border.bottom - border.top;
  const len = (token: string | undefined, ref: number) => {
    if (!token) return 0;
    const n = Number.parseFloat(token);
    return token.endsWith('%') ? (n / 100) * ref : n;
  };
  const inset = /^inset\(([^)]*)\)/.exec(value);
  if (inset) {
    const t =
      (inset[1] ?? '')
        .split(/\s+round\s+/)[0]
        ?.trim()
        .split(/\s+/) ?? [];
    const [top, right = top, bottom = top, left = right] = t;
    return len(top, h) + len(bottom, h) >= h || len(left, w) + len(right, w) >= w;
  }
  const radius = /^(?:circle|ellipse)\(\s*([^\s)]+)?(?:\s+([^\s)]+))?/.exec(value);
  if (radius?.[1] && !radius[1].startsWith('at')) {
    return (
      Number.parseFloat(radius[1]) === 0 ||
      (radius[2] !== undefined && Number.parseFloat(radius[2]) === 0)
    );
  }
  return false;
}

/**
 * Finds DOM text in the original source: first occurrence after the previous match, outside tags,
 * comments, scripts and styles. Falls back to an entity/whitespace-tolerant pattern.
 */
class SourceLocator {
  private cursor: number;
  private readonly dead: [number, number][] = [];

  constructor(private readonly src: string) {
    const skip =
      /<!--[\s\S]*?(?:--!?>|$)|<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|<[a-zA-Z/!?][^>]*>?/gi;
    for (const m of src.matchAll(skip)) this.dead.push([m.index, m.index + m[0].length]);
    const body = /<body[\s>]/i.exec(src);
    this.cursor = body ? body.index : 0;
  }

  locate(text: string): { start: number; end: number } | null {
    const found =
      this.exact(text, this.cursor) ?? this.fuzzy(text, this.cursor) ?? this.exact(text, 0);
    if (found && found.start >= this.cursor) this.cursor = found.end;
    return found;
  }

  private exact(text: string, from: number): { start: number; end: number } | null {
    for (let i = this.src.indexOf(text, from); i >= 0; i = this.src.indexOf(text, i + 1)) {
      if (!this.isDead(i)) return { start: i, end: i + text.length };
    }
    return null;
  }

  /** The DOM decoded entities and the source may wrap lines differently: match loosely, nearby. */
  private fuzzy(text: string, from: number): { start: number; end: number } | null {
    const prefix = text.slice(0, LOCATE_PREFIX);
    const tokens = prefix.match(/\s+|\S/gu) ?? [];
    const pattern = new RegExp(
      tokens
        .map((t) => (/^\s/u.test(t) ? SOURCE_SPACE : `(?:${escapeRegExp(t)}|${SOURCE_ENTITY})`))
        .join(''),
      'gu',
    );
    const nearby = this.src.slice(from, from + FUZZY_WINDOW);
    for (let m = pattern.exec(nearby); m; m = pattern.exec(nearby)) {
      const start = from + m.index;
      if (!this.isDead(start)) {
        return { start, end: start + m[0].length + (text.length - prefix.length) };
      }
      pattern.lastIndex = m.index + 1;
    }
    return null;
  }

  private isDead(pos: number): boolean {
    let lo = 0;
    let hi = this.dead.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const [s, e] = this.dead[mid] ?? [0, 0];
      if (pos < s) hi = mid - 1;
      else if (pos >= e) lo = mid + 1;
      else return true;
    }
    return false;
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/** Rendered text and source-only constructs (comments, template, noscript, meta) in source order. */
function interleave(
  observations: readonly HtmlObservation[],
  hiddenIds: ReadonlyMap<string, string[]>,
  sourceFindings: readonly Finding[],
): AiTextSegment[] {
  const extras = sourceFindings
    .filter((f) => SOURCE_TECHNIQUES.has(f.technique) && f.location.offset !== undefined)
    .sort((a, b) => (a.location.offset ?? 0) - (b.location.offset ?? 0));
  const out: AiTextSegment[] = [];
  const push = (segments: AiTextSegment[]) => {
    const last = out.at(-1);
    if (last && segments.length > 0 && !/\s$/.test(last.text)) last.text += '\n';
    out.push(...segments);
  };
  const pushExtra = (f: Finding) =>
    push([{ text: f.text, hidden: true, findingIds: [f.id], part: f.location.part ?? 'source' }]);
  let chunk: HtmlObservation[] = [];
  const flush = () => {
    if (chunk.length > 0) push(htmlAiText(chunk, hiddenIds));
    chunk = [];
  };
  let k = 0;
  for (const o of observations) {
    let next = extras[k];
    while (next && o.sourceOffset >= 0 && (next.location.offset ?? 0) < o.sourceOffset) {
      flush();
      pushExtra(next);
      next = extras[++k];
    }
    chunk.push(o);
  }
  flush();
  for (const f of extras.slice(k)) pushExtra(f);
  return out;
}

/** Splits smuggled invisible runs (tag characters, zero-width bits …) out of visible segments. */
function carveInvisibleRuns(
  segments: readonly AiTextSegment[],
  sourceFindings: readonly Finding[],
): AiTextSegment[] {
  const smuggled = sourceFindings.filter(
    (f) =>
      f.location.part === 'source' &&
      !SOURCE_TECHNIQUES.has(f.technique) &&
      f.technique !== 'ivs-legit',
  );
  if (smuggled.length === 0) return [...segments];
  const out: AiTextSegment[] = [];
  for (const seg of segments) {
    if (seg.hidden) {
      out.push(seg);
      continue;
    }
    let pos = 0;
    for (const m of seg.text.matchAll(INVISIBLE_RUN)) {
      const owner = smuggled.find((f) => f.text.includes(m[0]));
      if (!owner) continue;
      if (m.index > pos) out.push({ ...seg, text: seg.text.slice(pos, m.index) });
      out.push({ text: m[0], hidden: true, findingIds: [owner.id], part: seg.part ?? 'body' });
      pos = m.index + m[0].length;
    }
    if (pos === 0) out.push(seg);
    else if (pos < seg.text.length) out.push({ ...seg, text: seg.text.slice(pos) });
  }
  return out;
}
