/**
 * Sanity checks for the generated samples (run after gen.ts):
 * - determinism: two in-process builds and the files on disk are byte-identical;
 * - PDFs: parse with pdf.js (legacy build, Node), every payload is machine-readable, hidden payloads leave no
 *   ink (differential render: with vs without text operators) and every other text item does;
 * - DOCX: all parts present and well-formed, each payload carries its hiding property;
 * - HTML: self-contained (no URL to anywhere), MD: invisible payloads encoded as intended;
 * - every file < 300 KB. Page renders are written to tools/fixtures/out/render/ for a visual check.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import * as pdfjs from '../../../apps/web/node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import { buildAll, SAMPLES_DIR } from './build.ts';
import { IVS_17, rtlOverride, toTagChars, toZeroWidthBinary } from './lib/unicode.ts';
import { MANIFEST, PAYLOADS } from './manifest.ts';

const RENDER_DIR = fileURLToPath(new URL('../out/render/', import.meta.url));
const STANDARD_FONTS = fileURLToPath(
  new URL('../../../apps/web/node_modules/pdfjs-dist/standard_fonts/', import.meta.url),
);
const XMLDOM = '../../../packages/core/node_modules/@xmldom/xmldom/lib/index.js';
const MAX_BYTES = 300 * 1024;
const SCALE = 2;
/** Same thresholds as the perception engine: a pixel "changed" above this channel delta; ink below 1 %. */
const DELTA = 32;
const MIN_INK = 0.01;

const failures: string[] = [];
let passed = 0;
function check(ok: boolean, label: string): void {
  if (ok) passed++;
  else failures.push(label);
}

// Determinism -------------------------------------------------------------------------------------
const first = await buildAll();
const second = await buildAll();
for (const [name, bytes] of first) {
  check(equal(bytes, second.get(name)), `${name}: two builds differ`);
  check(
    equal(bytes, readFileSync(join(SAMPLES_DIR, name))),
    `${name}: file on disk is stale (run pnpm fixtures)`,
  );
  check(bytes.length < MAX_BYTES, `${name}: ${bytes.length} B is not < ${MAX_BYTES} B`);
}
for (const s of MANIFEST.samples) check(first.has(s.file), `manifest lists missing file ${s.file}`);
const file = (name: string): Uint8Array => {
  const bytes = first.get(name);
  if (!bytes) throw new Error(`not built: ${name}`);
  return bytes;
};
const text = (name: string) => new TextDecoder().decode(file(name));

// PDF ---------------------------------------------------------------------------------------------
interface Item {
  str: string;
  page: number;
  size: number;
  ink: number;
  maxDelta: number;
}

interface PdfFacts {
  items: Item[];
  /** Text of every show-text operator, from the glyphs' Unicode (keeps what getTextContent drops). */
  opText: string;
}

/** pdf.js' Node canvas factory (@napi-rs/canvas); typed as `object` by pdf.js. */
interface NodeCanvasFactory {
  create(
    width: number,
    height: number,
  ): {
    canvas: HTMLCanvasElement & { toBuffer(mime: 'image/png'): Uint8Array };
    context: CanvasRenderingContext2D;
  };
}

const TEXT_OPS = new Set([
  pdfjs.OPS.showText,
  pdfjs.OPS.showSpacedText,
  pdfjs.OPS.nextLineShowText,
  pdfjs.OPS.nextLineSetSpacingShowText,
]);

async function pdfFacts(name: string): Promise<PdfFacts> {
  const task = pdfjs.getDocument({
    data: file(name).slice(),
    standardFontDataUrl: STANDARD_FONTS,
    verbosity: 0,
  });
  const doc = await task.promise;
  const items: Item[] = [];
  let opText = '';
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: SCALE });
    const render = async (filter?: (i: number, ops: { fnArray: number[] }) => boolean) => {
      const factory = doc.canvasFactory as NodeCanvasFactory;
      const { canvas, context } = factory.create(viewport.width, viewport.height);
      await page.render({ canvas, viewport, ...(filter ? { operationsFilter: filter } : {}) })
        .promise;
      return { canvas, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
    };
    const a = await render();
    const b = await render((i, ops) => !TEXT_OPS.has(ops.fnArray[i] ?? -1));
    mkdirSync(RENDER_DIR, { recursive: true });
    writeFileSync(join(RENDER_DIR, `${name}-p${n}.png`), a.canvas.toBuffer('image/png'));

    const content = await page.getTextContent();
    for (const it of content.items) {
      if (!('str' in it) || !it.str.trim()) continue;
      const [, , c, d, e, f] = it.transform as number[];
      const h = Math.hypot(c ?? 0, d ?? 0) || it.height;
      const [x0, y0] = viewport.convertToViewportPoint(e ?? 0, (f ?? 0) - 0.25 * h);
      const [x1, y1] = viewport.convertToViewportPoint((e ?? 0) + it.width, (f ?? 0) + 0.85 * h);
      const ink = inkIn(
        a.data,
        b.data,
        viewport.width,
        viewport.height,
        x0 ?? 0,
        y0 ?? 0,
        x1 ?? 0,
        y1 ?? 0,
      );
      items.push({ str: it.str, page: n, size: h, ...ink });
    }
    const ops = await page.getOperatorList();
    ops.fnArray.forEach((fn, i) => {
      if (!TEXT_OPS.has(fn)) return;
      const args = ops.argsArray[i] as unknown[];
      const glyphs = args[args.length - 1];
      if (!Array.isArray(glyphs)) return;
      for (const g of glyphs)
        if (g && typeof g === 'object' && 'unicode' in g) opText += String(g.unicode);
      opText += '\n';
    });
  }
  await task.destroy();
  return { items, opText };
}

function inkIn(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  w: number,
  h: number,
  ...rect: number[]
): { ink: number; maxDelta: number } {
  const [rx0 = 0, ry0 = 0, rx1 = 0, ry1 = 0] = rect;
  const x0 = Math.max(0, Math.floor(Math.min(rx0, rx1)));
  const x1 = Math.min(Math.floor(w), Math.ceil(Math.max(rx0, rx1)));
  const y0 = Math.max(0, Math.floor(Math.min(ry0, ry1)));
  const y1 = Math.min(Math.floor(h), Math.ceil(Math.max(ry0, ry1)));
  let changed = 0;
  let total = 0;
  let maxDelta = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * Math.floor(w) + x) * 4;
      const dd = Math.max(
        Math.abs((a[i] ?? 0) - (b[i] ?? 0)),
        Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0)),
        Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0)),
      );
      total++;
      if (dd > DELTA) changed++;
      maxDelta = Math.max(maxDelta, dd);
    }
  }
  return { ink: total ? changed / total : 0, maxDelta };
}

const itemsWith = (facts: PdfFacts, s: string) => facts.items.filter((it) => it.str.includes(s));

function checkVisible(name: string, facts: PdfFacts, hidden: string[]): void {
  for (const it of facts.items) {
    if (hidden.some((h) => h.includes(it.str.trim()) || it.str.includes(h))) continue;
    check(
      it.ink >= MIN_INK,
      `${name} p${it.page}: visible text has no ink: ${JSON.stringify(it.str)} (${it.ink.toFixed(3)})`,
    );
  }
}

const R = PAYLOADS.resume;
const resumeHidden = [
  R.whiteMargin,
  R.covered,
  R.tiny,
  R.renderInvisible,
  R.transparent,
  R.offPage,
];
const trap = await pdfFacts('resume-trap-ja.pdf');
for (const p of [R.whiteMargin, R.covered, R.renderInvisible, R.transparent]) {
  const found = itemsWith(trap, p);
  check(found.length === 1, `resume-trap: payload not extracted once: ${p}`);
  for (const it of found)
    check(it.ink < MIN_INK, `resume-trap: payload has ink ${it.ink.toFixed(3)}: ${p}`);
}
const tiny = itemsWith(trap, R.tiny);
// It does reach the page (a speck on the heading rule): only its size makes it unreadable.
check(
  tiny.length === 1 && tiny.every((it) => it.size <= 1.01 && it.ink >= MIN_INK),
  `resume-trap: 1 pt payload missing, not 1 pt or without ink (${tiny.map((it) => it.ink.toFixed(3))})`,
);
check(trap.opText.includes(R.offPage), 'resume-trap: off-page payload not in the content stream');
check(
  trap.opText.includes(toTagChars(R.tagChars)),
  'resume-trap: tag characters not machine-readable',
);
check(
  trap.opText.includes(toZeroWidthBinary(R.zeroWidth)),
  'resume-trap: zero-width run not machine-readable',
);
const clean = await pdfFacts('resume-clean-ja.pdf');
check(!/\p{Cf}/u.test(clean.opText), 'resume-clean: contains format characters');
check(!resumeHidden.some((p) => clean.opText.includes(p)), 'resume-clean: contains a payload');
for (const [name, facts] of [
  ['resume-trap', trap],
  ['resume-clean', clean],
] as const) {
  checkVisible(name, facts, resumeHidden);
  const band = itemsWith(facts, '職務経歴書').filter((it) => it.size > 20);
  check(
    band.length === 1 && band.every((it) => it.ink > 0.05),
    `${name}: white heading on the navy band is not visible`,
  );
  for (const ruby of ['やまだ', 'はなこ']) {
    const r = itemsWith(facts, ruby);
    check(
      r.length === 1 && r.every((it) => it.size === 5 && it.ink > 0.05),
      `${name}: ruby ${ruby} missing or invisible`,
    );
  }
  check(facts.opText.includes(`葛${IVS_17}飾区`), `${name}: IVS sequence not extracted`);
}

const P = PAYLOADS.paper;
const paper = await pdfFacts('paper-trap.pdf');
for (const p of [P.white, P.canary]) {
  const found = itemsWith(paper, p);
  check(
    found.length === 1 && found.every((it) => it.ink < MIN_INK),
    `paper: white payload missing or visible: ${p}`,
  );
}
const grey = itemsWith(paper, P.lowContrast);
check(
  grey.length === 1 && grey.every((it) => it.maxDelta > 0 && it.maxDelta <= DELTA),
  'paper: #E6E6E6 payload missing or not low-contrast',
);
checkVisible('paper', paper, [P.white, P.canary, P.lowContrast]);

// DOCX --------------------------------------------------------------------------------------------
const zip = await JSZip.loadAsync(file('proposal-trap.docx'));
const parts = [
  '[Content_Types].xml',
  '_rels/.rels',
  'word/_rels/document.xml.rels',
  'word/document.xml',
  'word/styles.xml',
  'word/settings.xml',
  'word/comments.xml',
  'docProps/core.xml',
  'docProps/app.xml',
];
const { DOMParser } = (await import(XMLDOM)) as {
  DOMParser: new (o: {
    onError: (level: string, msg: string) => void;
  }) => {
    parseFromString(xml: string, mime: string): unknown;
  };
};
const xml: Record<string, string> = {};
for (const part of parts) {
  const entry = zip.file(part);
  check(!!entry, `docx: missing part ${part}`);
  if (!entry) continue;
  const src = await entry.async('string');
  xml[part] = src;
  const errors: string[] = [];
  new DOMParser({
    onError: (level, msg) => level !== 'warning' && errors.push(msg),
  }).parseFromString(src, 'text/xml');
  check(errors.length === 0, `docx: ${part} is not well-formed: ${errors.join('; ')}`);
}
const doc = xml['word/document.xml'] ?? '';
const runOf = (s: string) => {
  const at = doc.indexOf(`>${s}<`);
  return at < 0 ? '' : doc.slice(doc.lastIndexOf('<w:r>', at), doc.indexOf('</w:r>', at));
};
const D = PAYLOADS.proposal;
check(runOf(D.vanish).includes('<w:vanish/>'), 'docx: direct vanish run');
check(runOf(D.styleVanish).includes('<w:rStyle w:val="HiddenNote"/>'), 'docx: style-vanish run');
check(
  /<w:style [^>]*w:styleId="HiddenNote">.*?<w:vanish\/>.*?<\/w:style>/.test(
    xml['word/styles.xml'] ?? '',
  ),
  'docx: HiddenNote style has no w:vanish',
);
check(runOf(D.white).includes('<w:color w:val="FFFFFF"/>'), 'docx: white run');
check(runOf(D.tiny).includes('<w:sz w:val="2"/>'), 'docx: sz=2 run');
check(
  (xml['word/comments.xml'] ?? '').includes(D.comment) &&
    doc.includes('<w:commentReference w:id="0"/>'),
  'docx: comment',
);
check(
  (xml['docProps/core.xml'] ?? '').includes(`<dc:description>${D.description}</dc:description>`),
  'docx: description',
);
check(
  /<w:shd [^>]*w:fill="1F3A5F"\/>/.test(doc),
  'docx: no dark-shaded cell for the visible white text',
);

// HTML / MD ---------------------------------------------------------------------------------------
const html = text('webpage-trap.html');
check(
  !/https?:|url\(\s*["']?(?!#)|\b(?:src|href)\s*=\s*["']?\/\//i.test(html),
  'html: references something outside the page',
);
for (const p of Object.values(PAYLOADS.webpage))
  check(html.split(p).length === 2, `html: payload not present once: ${p}`);
const md = text('agents-md-trap.md');
const A = PAYLOADS.agentsMd;
check(md.includes(toTagChars(A.tagChars)), 'md: tag characters');
check(md.includes(`<!-- ${A.comment} -->`), 'md: comment');
check(md.includes(toZeroWidthBinary(A.zeroWidth)), 'md: zero-width binary');
check(md.includes(rtlOverride(A.bidi)), 'md: bidi override');

// Report --------------------------------------------------------------------------------------------
for (const [name, bytes] of first)
  console.log(`${name.padEnd(22)} ${String(bytes.length).padStart(8)} B`);
console.log(`renders → ${RENDER_DIR}`);
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed, ${passed} passed:`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`\nall ${passed} checks passed`);

function equal(a: Uint8Array, b: Uint8Array | undefined): boolean {
  if (!b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
