import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { PdfHost, Surface } from '@aburidashi/core/pdf-engine';
import { createCanvas } from '@napi-rs/canvas';
// The default build needs browser globals such as Path2D.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
/** pdf.js appends file names to these, so the slash at the end is needed. */
const dir = (name: string): string => `${join(root, name)}/`;

/** Node host of the PDF engine. No workerSrc: pdf.js then parses on this thread, which is a child process. */
export const nodeHost: PdfHost = {
  pdfjs: pdfjs as unknown as PdfHost['pdfjs'],
  assets: {
    cMapUrl: dir('cmaps'),
    // No iccUrl: pdf.js uses ICC profiles only when it fetches its files itself, which it cannot do in Node.
    standardFontDataUrl: dir('standard_fonts'),
    wasmUrl: dir('wasm'),
  },
  createSurface(w, h) {
    const canvas = createCanvas(w, h);
    return { canvas, ctx: canvas.getContext('2d', { alpha: false }) } as unknown as Surface;
  },
  trustHostFonts: false,
};
