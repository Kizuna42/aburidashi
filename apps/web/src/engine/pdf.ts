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
  type PdfAttachmentText,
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
import {
  type AnnotationData,
  annotationTexts,
  appearanceTexts,
  attachmentText,
  joinCollapsedItems,
  MAX_ATTACHMENT_BODIES,
  type OutlineNode,
  outlineTitles,
  scaleFor,
} from './pdf-helpers';

/** Device pixels per point for pages past maxPerceptionPages (display only). */
const DISPLAY_SCALE = 1.25;
/**
 * Pages read at all. Each page costs a render and an operator list even past maxPerceptionPages, so a
 * tiny file with a huge page tree could otherwise keep the tab busy for hours; later pages are reported
 * as not scanned in the coverage.
 */
export const MAX_PDF_PAGES = 1_000;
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
  setHScale: opCode('setHScale'),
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
    const un = Math.hypot(a, b);
    const vn = Math.hypot(c, d) || 1;
    const v: [number, number] = [c / vn, d / vn];
    // Tz 0 collapses the baseline vector; the run still advances perpendicular to the glyphs' up vector.
    const u: [number, number] = un > 0 ? [a / un, b / un] : [v[1], -v[0]];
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
  opList: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> },
): Promise<PdfAnnotationText[]> {
  const out: PdfAnnotationText[] = [];
  // 'any' also returns annotations flagged Hidden/NoView, which extractors read all the same.
  const annotations = (await page.getAnnotations({ intent: 'any' })) as AnnotationData[];
  const drawn = appearanceTexts(opList.fnArray, opList.argsArray, {
    beginAnnotation: OP_CODES.beginAnnotation ?? opCode('beginAnnotation'),
    endAnnotation: OP_CODES.endAnnotation ?? opCode('endAnnotation'),
    text: TEXT_OPS,
  });
  for (const a of annotations) {
    const subtype = typeof a.subtype === 'string' ? a.subtype : 'Annotation';
    let rect: Rect | undefined;
    if (Array.isArray(a.rect) && a.rect.length === 4) {
      const [x1, y1, x2, y2] = a.rect as number[];
      rect = boundsOf([
        applyMatrix(base.transform, x1 ?? 0, y1 ?? 0),
        applyMatrix(base.transform, x2 ?? 0, y2 ?? 0),
      ]);
    }
    const texts = annotationTexts(a);
    const ap = typeof a.id === 'string' ? drawn.get(a.id) : undefined;
    if (ap?.trim()) texts.push({ field: `${subtype} /AP`, text: ap });
    for (const { field, text } of texts) {
      out.push(
        rect
          ? { page: n, subtype: field, contents: text, rect }
          : { page: n, subtype: field, contents: text },
      );
    }
  }
  return out;
}

interface DocumentExtras {
  outline: string[];
  attachments: PdfAttachmentText[];
  /** Coverage detail of the document-level text beyond the info dictionary and XMP. */
  detail: string;
  complete: boolean;
}

/**
 * Outline (bookmark) titles and embedded files (name, /Desc, text body), which extractors read although no
 * page shows them. A part that pdf.js cannot read leaves the metadata check partial instead of failing.
 */
async function documentExtras(
  doc: PDFDocumentProxy,
  signal?: AbortSignal,
): Promise<DocumentExtras> {
  const notes: string[] = [];
  let complete = true;
  let outline: string[] = [];
  try {
    const read = outlineTitles((await doc.getOutline()) as OutlineNode[] | null);
    outline = read.titles;
    notes.push(`outline ${outline.length}${read.truncated ? '+' : ''}`);
    if (read.truncated) complete = false;
  } catch {
    notes.push('outline unreadable');
    complete = false;
  }
  const attachments: PdfAttachmentText[] = [];
  try {
    const files = await doc.getAttachments();
    let bodies = 0;
    let skipped = 0;
    for (const [id, spec] of files ?? []) {
      if (signal?.aborted) throw abortError(signal);
      const s = spec as { filename?: unknown; rawFilename?: unknown; description?: unknown };
      const name =
        typeof s.rawFilename === 'string' && s.rawFilename
          ? s.rawFilename
          : typeof s.filename === 'string'
            ? s.filename
            : id;
      const att: PdfAttachmentText = { name };
      if (typeof s.description === 'string' && s.description.trim()) {
        att.description = s.description;
      }
      if (bodies < MAX_ATTACHMENT_BODIES) {
        bodies++;
        try {
          const body = attachmentText(name, await doc.getAttachmentContent(id));
          if (body.text) att.text = body.text;
          if (body.truncated) skipped++;
        } catch {
          skipped++;
        }
      } else {
        skipped++;
      }
      attachments.push(att);
    }
    notes.push(`attachments ${attachments.length}`);
    if (skipped > 0) {
      notes.push(`${skipped} attachment bodies not read in full`);
      complete = false;
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    notes.push('attachments unreadable');
    complete = false;
  }
  return { outline, attachments, detail: notes.join(', '), complete };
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
    iccUrl: '/pdfjs/iccs/',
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
    const readPages = Math.min(pages, MAX_PDF_PAGES);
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
    for (let n = 1; n <= readPages; n++) {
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
        for (const raw of joinCollapsedItems(content.items)) {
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
        annotations.push(...(await pageAnnotations(page, base, n, opList)));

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
    const extras = await documentExtras(doc, signal);
    const metaFindings = scanPdfMetadata(
      {
        info: meta.info as Record<string, unknown>,
        xmp: typeof raw === 'string' ? raw : null,
        annotations,
        outline: extras.outline,
        attachments: extras.attachments,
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
      readPages === pages
        ? { check: 'pdf-structure', status: 'done' }
        : { check: 'pdf-structure', status: 'partial', detail: `pages 1-${readPages} of ${pages}` },
      {
        check: 'pdf-metadata',
        status: extras.complete ? 'done' : 'partial',
        detail: extras.detail,
      },
      readPages === pages
        ? { check: 'pdf-annotations', status: 'done' }
        : {
            check: 'pdf-annotations',
            status: 'partial',
            detail: `pages 1-${readPages} of ${pages}`,
          },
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
