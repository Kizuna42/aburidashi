import {
  type AiTextSegment,
  analyzePdfPage,
  type CoverageEntry,
  type Finding,
  makeIdFactory,
  measureInk,
  optionalContentKey,
  type PageMeta,
  type PageView,
  type PartialScan,
  type PdfAnnotationText,
  type PdfOpsCodes,
  type PdfTextItem,
  type Rect,
  type Settings,
  scanPdfMetadata,
  walkTextOps,
} from '@aburidashi/core';
import type { PageViewport, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import * as pdfjs from 'pdfjs-dist';
import type { TextContent, TextItem } from 'pdfjs-dist/types/src/display/api';

/** Device pixels per point for pages past maxPerceptionPages (display only). */
const DISPLAY_SCALE = 1.25;
/** Canvas area cap: keeps two RGBA buffers of a poster-sized page within mobile memory/canvas limits. */
const MAX_CANVAS_PIXELS = 12_000_000;
/** Above this area the page images are JPEG instead of PNG. */
const JPEG_ABOVE_PIXELS = 4_000_000;
const JPEG_QUALITY = 0.9;
/** Ink cells per text item: one per character, capped (partial-hiding resolution). */
const MAX_CELLS = 64;

interface BBoxReader {
  length: number;
  isEmpty(i: number): boolean;
  minX(i: number): number;
  minY(i: number): number;
  maxX(i: number): number;
  maxY(i: number): number;
}

interface Surface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

type Matrix = readonly number[];

const OPS = pdfjs.OPS as unknown as Record<string, number>;

function opCode(name: string): number {
  const code = OPS[name];
  if (code === undefined) throw new Error(`pdf.js OPS.${name} is missing`);
  return code;
}

const OP_CODES: PdfOpsCodes = {
  save: opCode('save'),
  restore: opCode('restore'),
  setFillRGBColor: opCode('setFillRGBColor'),
  setGState: opCode('setGState'),
  setTextRenderingMode: opCode('setTextRenderingMode'),
  setFont: opCode('setFont'),
  showText: opCode('showText'),
  showSpacedText: opCode('showSpacedText'),
  nextLineShowText: opCode('nextLineShowText'),
  nextLineSetSpacingShowText: opCode('nextLineSetSpacingShowText'),
  beginMarkedContentProps: opCode('beginMarkedContentProps'),
  endMarkedContent: opCode('endMarkedContent'),
  beginMarkedContent: opCode('beginMarkedContent'),
  transform: opCode('transform'),
  beginText: opCode('beginText'),
  setTextMatrix: opCode('setTextMatrix'),
  paintFormXObjectBegin: opCode('paintFormXObjectBegin'),
  paintFormXObjectEnd: opCode('paintFormXObjectEnd'),
  setFillColorN: opCode('setFillColorN'),
  setFillTransparent: opCode('setFillTransparent'),
  beginAnnotation: opCode('beginAnnotation'),
  endAnnotation: opCode('endAnnotation'),
};

const TEXT_OPS: ReadonlySet<number> = new Set([
  OP_CODES.showText,
  OP_CODES.showSpacedText,
  OP_CODES.nextLineShowText,
  OP_CODES.nextLineSetSpacingShowText,
]);

function configureWorker(): void {
  if (pdfjs.GlobalWorkerOptions.workerSrc !== '/pdfjs/pdf.worker.min.mjs') {
    pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
  }
}

function surface(viewport: PageViewport): Surface {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  if (!ctx) throw new Error('Canvas 2D is not available');
  return { canvas, ctx };
}

function release(s: Surface | null): void {
  if (!s) return;
  s.canvas.width = 0;
  s.canvas.height = 0;
}

function toUrl(canvas: HTMLCanvasElement): Promise<string> {
  const jpeg = canvas.width * canvas.height > JPEG_ABOVE_PIXELS;
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob ? resolve(URL.createObjectURL(blob)) : reject(new Error('Page image encoding failed')),
      jpeg ? 'image/jpeg' : 'image/png',
      jpeg ? JPEG_QUALITY : undefined,
    );
  });
}

function scaleFor(base: PageViewport, wanted: number): number {
  const area = base.width * base.height * wanted * wanted;
  return area > MAX_CANVAS_PIXELS
    ? Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height))
    : wanted;
}

function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
  return [
    (m[0] ?? 1) * x + (m[2] ?? 0) * y + (m[4] ?? 0),
    (m[1] ?? 0) * x + (m[3] ?? 1) * y + (m[5] ?? 0),
  ];
}

function boundsOf(points: readonly [number, number][]): Rect {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function isTextItem(item: TextContent['items'][number]): item is TextItem {
  return 'str' in item;
}

interface PlacedItem {
  str: string;
  eol: boolean;
  fontSizePt: number;
  /** Device pixels of the viewport the page was rendered with. */
  rectPx: Rect;
  axis?: 'x' | 'y';
}

/**
 * Text item → device rectangle. Horizontal runs span baseline-0.25h … baseline+0.85h along the baseline
 * direction (rotation-safe: the four corners are mapped); vertical (CJK tategaki) runs are a column of
 * width ~1.1 em centred on the origin, advancing downwards.
 */
function placeItem(item: TextItem, vertical: boolean, viewport: PageViewport): PlacedItem {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = item.transform as number[];
  const T = viewport.transform;
  let corners: [number, number][];
  let size: number;
  let advance: [number, number];
  if (vertical) {
    size = Math.hypot(a, b) || item.width;
    const half = size * 0.55;
    corners = [
      [e - half, f],
      [e + half, f],
      [e - half, f - item.height],
      [e + half, f - item.height],
    ];
    advance = [0, -1];
  } else {
    size = Math.hypot(c, d) || item.height;
    const un = Math.hypot(a, b) || 1;
    const vn = Math.hypot(c, d) || 1;
    const u: [number, number] = [a / un, b / un];
    const v: [number, number] = [c / vn, d / vn];
    corners = [];
    for (const s of [0, item.width]) {
      for (const t of [-0.25 * size, 0.85 * size])
        corners.push([e + u[0] * s + v[0] * t, f + u[1] * s + v[1] * t]);
    }
    advance = u;
  }
  const rectPx = boundsOf(corners.map(([x, y]) => applyMatrix(T, x, y)));
  const [dx, dy] = [
    (T[0] ?? 0) * advance[0] + (T[2] ?? 0) * advance[1],
    (T[1] ?? 0) * advance[0] + (T[3] ?? 0) * advance[1],
  ];
  const len = Math.hypot(dx, dy) || 1;
  let axis: 'x' | 'y' | undefined;
  if (item.dir !== 'rtl') {
    if (dx / len > 0.999) axis = 'x';
    else if (dy / len > 0.999) axis = 'y';
  }
  const placed: PlacedItem = { str: item.str, eol: item.hasEOL, fontSizePt: size, rectPx };
  if (axis) placed.axis = axis;
  return placed;
}

function intersects(r: Rect, w: number, h: number): boolean {
  return r.x < w && r.y < h && r.x + r.w > 0 && r.y + r.h > 0;
}

/** Optional-content keys hidden in the default configuration, including membership dictionaries on this page. */
function hiddenOptionalContent(
  config: Awaited<ReturnType<PDFDocumentProxy['getOptionalContentConfig']>> | null,
  hiddenGroups: readonly string[],
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
): string[] {
  const hidden = new Set(hiddenGroups);
  if (!config) return [...hidden];
  for (let i = 0; i < fnArray.length; i++) {
    if (fnArray[i] !== OP_CODES.beginMarkedContentProps) continue;
    const args = argsArray[i];
    if (!Array.isArray(args) || args[0] !== 'OC') continue;
    const props = args[1] as { type?: unknown } | null;
    if (props?.type !== 'OCMD') continue;
    const key = optionalContentKey(props);
    if (key && !config.isVisible(props)) hidden.add(key);
  }
  return [...hidden];
}

async function pageAnnotations(
  page: PDFPageProxy,
  base: PageViewport,
  n: number,
): Promise<PdfAnnotationText[]> {
  const out: PdfAnnotationText[] = [];
  const annotations = (await page.getAnnotations()) as {
    subtype?: unknown;
    contentsObj?: { str?: unknown };
    fieldValue?: unknown;
    rect?: unknown;
  }[];
  for (const a of annotations) {
    const subtype = typeof a.subtype === 'string' ? a.subtype : 'Annotation';
    if (subtype === 'Popup') continue;
    let rect: Rect | undefined;
    if (Array.isArray(a.rect) && a.rect.length === 4) {
      const [x1, y1, x2, y2] = a.rect as number[];
      rect = boundsOf([
        applyMatrix(base.transform, x1 ?? 0, y1 ?? 0),
        applyMatrix(base.transform, x2 ?? 0, y2 ?? 0),
      ]);
    }
    const texts = [a.contentsObj?.str, subtype === 'Widget' ? a.fieldValue : undefined];
    for (const t of texts) {
      if (typeof t !== 'string' || !t.trim()) continue;
      out.push(rect ? { page: n, subtype, contents: t, rect } : { page: n, subtype, contents: t });
    }
  }
  return out;
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The scan was aborted', 'AbortError');
}

/**
 * Scans a PDF in the browser: per page, a normal render (A) and a text-free render (B) are compared under
 * every text item (pages 1..maxPerceptionPages), the operator list explains why ink is missing, and the rest of
 * the document (later pages, metadata, annotations, optional content) is checked structurally.
 */
export async function scanPdf(
  bytes: Uint8Array,
  opts: {
    settings: Settings;
    signal?: AbortSignal;
    onProgress?: (p: {
      stage: 'parse' | 'render' | 'analyze';
      page?: number;
      pages?: number;
    }) => void;
  },
): Promise<PartialScan> {
  const { settings, signal, onProgress } = opts;
  signal?.throwIfAborted();
  configureWorker();
  onProgress?.({ stage: 'parse' });
  const task = pdfjs.getDocument({
    // pdf.js 6 has no eval code path any more (the isEvalSupported option is gone); CSP forbids eval anyway.
    data: bytes.slice(),
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    useSystemFonts: false,
    disableAutoFetch: true,
    disableStream: true,
  });
  const onAbort = () => void task.destroy();
  signal?.addEventListener('abort', onAbort, { once: true });
  const urls: string[] = [];
  try {
    const doc = await task.promise;
    const nextId = makeIdFactory('pdf');
    const pages = doc.numPages;
    const findings: Finding[] = [];
    const aiText: AiTextSegment[] = [];
    const metas: PageMeta[] = [];
    const views: PageView[] = [];
    const annotations: PdfAnnotationText[] = [];

    let ocConfig: Awaited<ReturnType<PDFDocumentProxy['getOptionalContentConfig']>> | null = null;
    const hiddenGroups: string[] = [];
    let groupCount = 0;
    let layersReadable = true;
    try {
      ocConfig = await doc.getOptionalContentConfig();
      for (const [id, group] of ocConfig as unknown as Iterable<[string, { visible: boolean }]>) {
        groupCount++;
        if (!group.visible) hiddenGroups.push(optionalContentKey({ type: 'OCG', id }) ?? id);
      }
    } catch {
      layersReadable = false;
    }

    let perceived = 0;
    for (let n = 1; n <= pages; n++) {
      if (signal?.aborted) throw abortError(signal);
      const page = await doc.getPage(n);
      let a: Surface | null = null;
      let b: Surface | null = null;
      try {
        const perception = n <= settings.maxPerceptionPages;
        onProgress?.({ stage: 'render', page: n, pages });
        const base = page.getViewport({ scale: 1 });
        const scale = scaleFor(base, perception ? settings.renderScale : DISPLAY_SCALE);
        const viewport = page.getViewport({ scale });
        a = surface(viewport);
        await page.render({
          canvas: a.canvas,
          canvasContext: a.ctx,
          viewport,
          recordOperations: true,
        }).promise;
        const recorded =
          (page as unknown as { recordedBBoxes?: BBoxReader | null }).recordedBBoxes ?? null;
        const opList = await page.getOperatorList();
        if (perception) {
          b = surface(viewport);
          await page.render({
            canvas: b.canvas,
            canvasContext: b.ctx,
            viewport,
            operationsFilter: (i, list) => !TEXT_OPS.has(list.fnArray[i] ?? -1),
          }).promise;
        }
        if (signal?.aborted) throw abortError(signal);
        onProgress?.({ stage: 'analyze', page: n, pages });

        const W = a.canvas.width;
        const H = a.canvas.height;
        const rectFor = (i: number): Rect | null => {
          if (!recorded || i >= recorded.length || recorded.isEmpty(i)) return null;
          const x = (recorded.minX(i) * W) / scale;
          const y = (recorded.minY(i) * H) / scale;
          return {
            x,
            y,
            w: (recorded.maxX(i) * W) / scale - x,
            h: (recorded.maxY(i) * H) / scale - y,
          };
        };
        const ops = walkTextOps(opList.fnArray, opList.argsArray, OP_CODES, rectFor);
        const content = await page.getTextContent();
        const pixelsA = a.ctx.getImageData(0, 0, W, H).data;
        const pixelsB = b ? b.ctx.getImageData(0, 0, W, H).data : null;
        const items: PdfTextItem[] = [];
        for (const raw of content.items) {
          if (!isTextItem(raw)) continue;
          const vertical = content.styles[raw.fontName]?.vertical === true;
          const placed = placeItem(raw, vertical, viewport);
          const inPage = intersects(placed.rectPx, W, H);
          const measurable = inPage && raw.str.trim() !== '';
          const cells = placed.axis
            ? Math.min(MAX_CELLS, Math.max(1, Array.from(raw.str).length))
            : 1;
          const item: PdfTextItem = {
            str: placed.str,
            rect: {
              x: placed.rectPx.x / scale,
              y: placed.rectPx.y / scale,
              w: placed.rectPx.w / scale,
              h: placed.rectPx.h / scale,
            },
            fontSizePt: placed.fontSizePt,
            inPage,
            ink:
              measurable && pixelsB
                ? measureInk(pixelsA, pixelsB, W, H, placed.rectPx, { cells })
                : null,
            eol: placed.eol,
          };
          if (placed.axis) item.axis = placed.axis;
          if (measurable && !pixelsB) {
            item.bg = measureInk(pixelsA, pixelsA, W, H, placed.rectPx).bgColor;
          }
          items.push(item);
        }

        const analysis = analyzePdfPage(
          {
            page: n,
            widthPt: base.width,
            heightPt: base.height,
            items,
            ops,
            hiddenOcIds: hiddenOptionalContent(
              ocConfig,
              hiddenGroups,
              opList.fnArray,
              opList.argsArray,
            ),
            perception,
          },
          settings,
          nextId,
        );
        findings.push(...analysis.findings);
        aiText.push(...analysis.aiText);
        annotations.push(...(await pageAnnotations(page, base, n)));

        const humanImage = await toUrl(a.canvas);
        urls.push(humanImage);
        const view: PageView = {
          page: n,
          widthPt: base.width,
          heightPt: base.height,
          humanImage,
          scale,
          items: analysis.items,
        };
        if (b) {
          view.textlessImage = await toUrl(b.canvas);
          urls.push(view.textlessImage);
        }
        views.push(view);
        metas.push({
          page: n,
          widthPt: base.width,
          heightPt: base.height,
          perception: perception ? 'done' : 'skipped',
          bodyFontMedianPt: analysis.bodyFontMedianPt,
        });
        if (perception) perceived++;
      } finally {
        release(a);
        release(b);
        page.cleanup();
      }
    }

    const meta = await doc.getMetadata();
    const raw = meta.metadata?.getRaw();
    const metaFindings = scanPdfMetadata(
      {
        info: meta.info as Record<string, unknown>,
        xmp: typeof raw === 'string' ? raw : null,
        annotations,
      },
      nextId,
    );
    findings.push(...metaFindings);
    for (const f of metaFindings) {
      if (f.technique !== 'metadata' && f.technique !== 'annotation') continue;
      const segment: AiTextSegment = { text: `${f.text}\n`, hidden: true, findingIds: [f.id] };
      if (f.location.part) segment.part = f.location.part;
      if (f.location.page !== undefined) segment.page = f.location.page;
      aiText.push(segment);
    }

    const coverage: CoverageEntry[] = [
      perceived === pages
        ? { check: 'pdf-perception', status: 'done' }
        : perceived === 0
          ? { check: 'pdf-perception', status: 'skipped', detail: `pages 0 of ${pages}` }
          : {
              check: 'pdf-perception',
              status: 'partial',
              detail: `pages 1-${perceived} of ${pages}`,
            },
      { check: 'pdf-structure', status: 'done' },
      { check: 'pdf-metadata', status: 'done' },
      { check: 'pdf-annotations', status: 'done' },
      layersReadable
        ? {
            check: 'pdf-layers',
            status: 'done',
            detail: `${hiddenGroups.length} hidden of ${groupCount}`,
          }
        : { check: 'pdf-layers', status: 'partial', detail: 'optional content unreadable' },
      { check: 'unicode', status: 'done' },
      { check: 'phrases', status: 'done' },
      { check: 'ocr', status: 'not-supported' },
      { check: 'glyph-remap', status: 'not-supported' },
    ];
    return {
      kind: 'pdf',
      findings,
      aiText,
      coverage,
      pages: metas,
      view: { kind: 'pages', pages: views },
    };
  } catch (error) {
    for (const url of urls) URL.revokeObjectURL(url);
    if (signal?.aborted) throw abortError(signal);
    throw error;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await task.destroy();
  }
}
