import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PdfHost, Surface } from '../src/pdf/engine';

const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const dir = (name: string): string => `${join(root, name)}/`;

/** A minimal Node host for the PDF engine, so its tests run without a browser. */
export function nodeHost(overrides: Partial<PdfHost> = {}): PdfHost {
  return {
    pdfjs: pdfjs as unknown as PdfHost['pdfjs'],
    assets: {
      cMapUrl: dir('cmaps'),
      iccUrl: dir('iccs'),
      standardFontDataUrl: dir('standard_fonts'),
      wasmUrl: dir('wasm'),
    },
    createSurface(w, h) {
      const canvas = createCanvas(w, h);
      return { canvas, ctx: canvas.getContext('2d', { alpha: false }) } as unknown as Surface;
    },
    trustHostFonts: false,
    ...overrides,
  };
}
