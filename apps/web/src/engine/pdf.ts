import { createPdfScanner, type PdfHost } from '@aburidashi/core/pdf-engine';
import * as pdfjs from 'pdfjs-dist';

const WORKER_SRC = '/pdfjs/pdf.worker.min.mjs';
/** Above this area the page images are JPEG instead of PNG. */
const JPEG_ABOVE_PIXELS = 4_000_000;
const JPEG_QUALITY = 0.9;

/** The browser side of core's PDF engine: canvas elements, object URLs and same-origin pdf.js files. */
const host: PdfHost = {
  pdfjs,
  assets: {
    cMapUrl: '/pdfjs/cmaps/',
    iccUrl: '/pdfjs/iccs/',
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
  },
  createSurface(w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    return { canvas, ctx };
  },
  encodePage({ canvas }) {
    const jpeg = canvas.width * canvas.height > JPEG_ABOVE_PIXELS;
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) =>
          blob
            ? resolve(URL.createObjectURL(blob))
            : reject(new Error('Page image encoding failed')),
        jpeg ? 'image/jpeg' : 'image/png',
        jpeg ? JPEG_QUALITY : undefined,
      );
    });
  },
  revokePage: (url) => URL.revokeObjectURL(url),
  trustHostFonts: true,
};

pdfjs.GlobalWorkerOptions.workerSrc = WORKER_SRC;

/** Scans a PDF in the browser (core pdf/engine.ts). */
export const scanPdf = createPdfScanner(host);
