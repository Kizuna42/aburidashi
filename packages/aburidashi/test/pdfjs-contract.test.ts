import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PDFPageProxy } from 'pdfjs-dist';
import { expect, it, onTestFinished } from 'vitest';
import { line, pdf } from '../../core/test/pdf-builder';
import { nodeHost } from '../src/node-host';
import { SAMPLES } from './helpers';

/** The engine relies on two parts of pdf.js that are not in its documented API. Check them on every upgrade. */
async function render(bytes: Uint8Array): Promise<PDFPageProxy> {
  const task = nodeHost.pdfjs.getDocument({ data: bytes, ...nodeHost.assets, cMapPacked: true });
  onTestFinished(() => task.destroy());
  const page = await (await task.promise).getPage(1);
  const viewport = page.getViewport({ scale: 1 });
  const { canvas, ctx } = nodeHost.createSurface(viewport.width, viewport.height);
  await page.render({ canvas, canvasContext: ctx, viewport, recordOperations: true }).promise;
  return page;
}

interface BBoxes {
  length: number;
  isEmpty(i: number): boolean;
  minX(i: number): number;
  minY(i: number): number;
  maxX(i: number): number;
  maxY(i: number): number;
}

/** The box of an operation in points, for the 400 pt pages of pdf-builder. */
async function boxOf(page: PDFPageProxy, op: number): Promise<number[] | null> {
  const { recordedBBoxes: boxes } = page as unknown as { recordedBBoxes: BBoxes };
  const { fnArray } = await page.getOperatorList();
  expect(boxes.length).toBe(fnArray.length);
  const i = fnArray.indexOf(op);
  expect(i).toBeGreaterThanOrEqual(0);
  if (boxes.isEmpty(i)) return null;
  return [boxes.minX(i), boxes.minY(i), boxes.maxX(i), boxes.maxY(i)].map((v) => v * 400);
}

it('recordedBBoxes has the painted box of each operation, as fractions of the page', async () => {
  const { constructPath, showText } = nodeHost.pdfjs.OPS;
  const page = await render(pdf(`0.5 g 100 100 50 50 re f ${line('Calibri', { font: 'F2' })}`));
  // Origin top left, rounded outwards to 1/256 of the page.
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = (await boxOf(page, constructPath)) ?? [];
  for (const [actual, exact] of [
    [100 - x0, 0],
    [250 - y0, 0],
    [x1, 150],
    [y1, 300],
  ] as const) {
    expect(actual - exact).toBeGreaterThanOrEqual(-0.01);
    expect(actual - exact).toBeLessThan(2);
  }
  // Text of a host font is measured, so it has a box of its own, 100 pt below the top.
  const [, top = 0, , bottom = 400] = (await boxOf(page, showText)) ?? [];
  expect(top).toBeGreaterThan(70);
  expect(bottom).toBeLessThan(120);
});

it('recordedBBoxes is empty for text that is not painted', async () => {
  const page = await render(pdf(line('Calibri', { font: 'F2', before: '3 Tr' })));
  expect(await boxOf(page, nodeHost.pdfjs.OPS.showText)).toBeNull();
});

it('recordedBBoxes does not measure text drawn as paths: the engine places that itself', async () => {
  // When this fails after an upgrade, unmeasuredFont() in core's pdf/engine.ts may no longer be needed.
  const page = await render(pdf(line('Helvetica')));
  expect(await boxOf(page, nodeHost.pdfjs.OPS.showText)).toEqual([0, 0, 400, 400]);
  const { items } = await page.getTextContent();
  const name = items.flatMap((i) => ('fontName' in i ? [i.fontName] : []))[0] ?? '';
  expect(page.commonObjs.get(name)).toMatchObject({ disableFontFace: true, vertical: false });
});

it('ICC profiles are not used in Node, whatever iccUrl says', async () => {
  // When this fails after an upgrade, Node can match the web app's CMYK colours: see DESIGN.md 9.1.
  const cyan = async (assets: object) => {
    const bytes = pdf('1 0 0 0 k 0 0 400 400 re f');
    const task = nodeHost.pdfjs.getDocument({ data: bytes, ...nodeHost.assets, ...assets });
    onTestFinished(() => task.destroy());
    const page = await (await task.promise).getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const { canvas, ctx } = nodeHost.createSurface(viewport.width, viewport.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return [...ctx.getImageData(200, 200, 1, 1).data];
  };
  // First with the profile: pdf.js decides once per process. A browser paints [0, 173, 239].
  const iccUrl = nodeHost.assets.wasmUrl.replace(/wasm\/$/, 'iccs/');
  expect(await cyan({ iccUrl })).toEqual([0, 185, 242, 255]);
  expect(await cyan({})).toEqual([0, 185, 242, 255]);
  expect(nodeHost.assets).not.toHaveProperty('iccUrl');
});

it('missingFile is true exactly for a font that is not in the file and not a standard one', async () => {
  const missing = async (bytes: Uint8Array) => {
    const page = await render(bytes);
    const { items } = await page.getTextContent();
    const names = new Set(items.flatMap((i) => ('fontName' in i ? [i.fontName] : [])));
    expect(names.size).toBeGreaterThan(0);
    return [...names].map((n) => (page.commonObjs.get(n) as { missingFile?: boolean }).missingFile);
  };
  expect(await missing(pdf(line('Calibri', { font: 'F2' })))).toEqual([true]);
  expect(await missing(pdf(line('Helvetica')))).not.toContain(true);
  const embedded = new Uint8Array(await readFile(join(SAMPLES, 'resume-clean-ja.pdf')));
  expect(await missing(embedded)).not.toContain(true);
});
