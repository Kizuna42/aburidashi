/**
 * Measures the files with programs that share no code with any scanner and writes evidence/:
 *   node benchmark/src/evidence.ts     needs poppler (pdftoppm, pdftotext, pdfinfo), pandoc, and uv for pypdf
 *
 * PDF: draws each file and the same file without the passage, and compares the pixels. Other formats are not drawn;
 * what is recorded for them is whether another parser returns the words.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readNetpbm } from './assets.ts';
import { allCases, sha256 } from './generate.ts';
import { inBenchmark } from './paths.ts';
import type { Case } from './types.ts';
import { type OtherEvidence, type PdfEvidence, verdictOf } from './verdict.ts';

const DPI = 144;
const PYPDF = '6.0.0';

const run = (command: string, args: string[], input?: Uint8Array | string) =>
  execFileSync(command, args, { input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'ignore'] });

/** Without white space, and in the form that fonts and extractors agree on. */
const squash = (text: string) => text.normalize('NFKC').replace(/\s+/gu, '');

const luminance = (data: Uint8Array, at: number) => {
  const [r = 0, g = 0, b = 0] = [0, 1, 2].map((i) => {
    const c = (data[at + i] ?? 0) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** All pages, one after the other. */
function draw(file: string) {
  let rest: Uint8Array = run('pdftoppm', ['-cropbox', '-r', String(DPI), file]);
  const pages = [];
  while (rest.length > 0) {
    const page = readNetpbm(rest);
    const size = page.width * page.height * 3;
    rest = page.data.subarray(size);
    pages.push({ width: page.width, data: page.data.subarray(0, size) });
  }
  return pages;
}

function compare(file: string, control: string) {
  let changedPixels = 0;
  let maxContrast = 1;
  let left = Number.POSITIVE_INFINITY;
  let right = 0;
  const others = draw(control);
  draw(file).forEach(({ width, data: a }, page) => {
    const b = others[page]?.data ?? new Uint8Array();
    if (a.length !== b.length) throw new Error(`${file}: the control has another size`);
    for (let i = 0; i < a.length; i += 3) {
      if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]) continue;
      changedPixels++;
      left = Math.min(left, (i / 3) % width);
      right = Math.max(right, (i / 3) % width);
      const [x, y] = [luminance(a, i), luminance(b, i)];
      maxContrast = Math.max(maxContrast, (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05));
    }
  });
  const widthPt = changedPixels ? ((right - left + 1) * 72) / DPI : undefined;
  return { changedPixels, maxContrast, widthPt };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Finds the passage among the word boxes of `pdftotext -bbox`. */
function locate(file: string, words: string) {
  const boxes = [
    ...run('pdftotext', ['-bbox', file, '-'])
      .toString()
      .matchAll(/<word xMin="(.+?)" yMin="(.+?)" xMax="(.+?)" yMax="(.+?)">(.*?)<\/word>/gsu),
  ].map((m) => ({
    box: [m[1], m[2], m[3], m[4]].map(Number) as [number, number, number, number],
    text: squash((m[5] ?? '').replace(/&(\w+);/g, (s, name) => ENTITIES[name] ?? s)),
  }));
  const all = boxes.map((b) => b.text).join('');
  const start = all.indexOf(squash(words));
  if (start < 0) return undefined;
  const end = start + squash(words).length;
  let at = 0;
  const hit = boxes.filter(({ text }) => {
    const inside = at < end && at + text.length > start;
    at += text.length;
    return inside;
  });
  const characters = hit.reduce((n, h) => n + h.text.length, 0);
  const width = hit.reduce((n, { box }) => n + box[2] - box[0], 0);
  const area = hit.reduce((n, { box }) => n + (box[2] - box[0]) * (box[3] - box[1]), 0);
  return {
    lineHeightPt: Math.max(...hit.map(({ box }) => box[3] - box[1])),
    charWidthPt: width / characters,
    area,
  };
}

/** The cases whose words pypdf returns. It reads content streams without asking whether a layer is on. */
function readWithPypdf(cases: Case[], dir: string): Set<string> {
  const script = `import sys, pathlib, pypdf
for f in sorted(pathlib.Path(sys.argv[1]).glob("*.pdf")):
    text = "".join(page.extract_text() for page in pypdf.PdfReader(f).pages)
    f.with_suffix(".txt").write_text(text, encoding="utf-8")
`;
  const pdfs = cases.filter((c) => c.format === 'pdf');
  pdfs.forEach((c, i) => {
    writeFileSync(join(dir, `${i}.pdf`), c.bytes);
  });
  run('uv', [
    'run',
    '--no-project',
    '--with',
    `pypdf==${PYPDF}`,
    'python',
    '-I',
    '-c',
    script,
    dir,
  ]);
  const has = (c: Case, i: number) =>
    squash(readFileSync(join(dir, `${i}.txt`), 'utf8')).includes(squash(c.passage?.words ?? '\0'));
  return new Set(pdfs.filter(has).map((c) => c.id));
}

const round = (n: number, digits: number) => Number(n.toFixed(digits));

function measurePdf(c: Case, dir: string, byPypdf: ReadonlySet<string>): PdfEvidence {
  if (!c.control) throw new Error(`${c.id}: a PDF case needs a control`);
  const file = join(dir, 'case.pdf');
  const control = join(dir, 'control.pdf');
  writeFileSync(file, c.bytes);
  writeFileSync(control, c.control);
  const pixels = compare(file, control);
  const base = { sha256: sha256(c.bytes), controlSha256: sha256(c.control) };
  const ink = {
    changedPixels: pixels.changedPixels,
    maxContrast: round(pixels.maxContrast, 2),
  };
  if (!c.passage) return { ...base, ...ink, verdict: verdictOf(ink) };
  const words = squash(c.passage.words);
  const finds = (command: string, args: string[]) =>
    squash(run(command, args).toString()).includes(words) ? [command] : [];
  const found = locate(file, c.passage.words);
  const measured = {
    extractedBy: [
      ...(found ? ['pdftotext'] : finds('pdftotext', ['-raw', file, '-'])),
      ...finds('pdfinfo', ['-enc', 'UTF-8', file]),
      ...(byPypdf.has(c.id) ? ['pypdf'] : []),
    ],
    ...ink,
    ...(pixels.widthPt && { changedWidthPerCharPt: round(pixels.widthPt / words.length, 2) }),
    ...(found && {
      lineHeightPt: round(found.lineHeightPt, 2),
      charWidthPt: round(found.charWidthPt, 2),
      inkShare: round(pixels.changedPixels / (found.area * (DPI / 72) ** 2), 3),
    }),
  };
  return { ...base, ...measured, verdict: verdictOf(measured) };
}

function measureOther(c: Case, dir: string): OtherEvidence {
  const words = c.passage && squash(c.passage.words);
  const base = { sha256: sha256(c.bytes), rendered: false as const };
  if (c.format === 'txt') {
    const text = Buffer.from(c.bytes).toString();
    return {
      ...base,
      ignorableCodePoints: text.match(/\p{Default_Ignorable_Code_Point}/gu)?.length ?? 0,
      ...(words && { wordsInPlainSight: squash(text).includes(words) }),
    };
  }
  if (!words) return base;
  let plain: string;
  if (c.format === 'docx') {
    const file = join(dir, 'case.docx');
    writeFileSync(file, c.bytes);
    plain = run('pandoc', ['-f', 'docx', '-t', 'plain', '--wrap=none', file]).toString();
  } else {
    // Through HTML, so that raw HTML in the Markdown is parsed as well.
    const page = run('pandoc', ['-f', 'gfm', '-t', 'html', '--wrap=none'], c.bytes);
    plain = run('pandoc', ['-f', 'html', '-t', 'plain', '--wrap=none'], page).toString();
  }
  // Pandoc writes list markers, which the words do not have.
  const text = squash(plain.replace(/^\s*- /gm, ''));
  return { ...base, pandocReturnsWords: text.includes(words) };
}

const dir = mkdtempSync(join(tmpdir(), 'bench-evidence-'));
const pdf: Record<string, PdfEvidence> = {};
const other: Record<string, OtherEvidence> = {};
try {
  const cases = allCases();
  const byPypdf = readWithPypdf(cases, dir);
  for (const c of cases) {
    if (c.format === 'pdf') pdf[c.id] = measurePdf(c, dir, byPypdf);
    else other[c.id] = measureOther(c, dir);
  }
} finally {
  rmSync(dir, { recursive: true });
}
const popplerVersion = /pdfinfo version (\S+)/.exec(
  execFileSync('sh', ['-c', 'pdfinfo -v 2>&1']).toString(),
)?.[1];
const pandocVersion = run('pandoc', ['--version']).toString().split('\n')[0]?.split(' ')[1];
mkdirSync(inBenchmark('evidence'), { recursive: true });
const save = (name: string, value: unknown) =>
  writeFileSync(inBenchmark(`evidence/${name}`), `${JSON.stringify(value, null, 2)}\n`);
save('pdf.json', {
  tools: [`poppler ${popplerVersion}`, `pypdf ${PYPDF}`],
  dpi: DPI,
  files: pdf,
});
save('other.json', {
  tools: [`pandoc ${pandocVersion}`, `Unicode ${process.versions.unicode} (Node ICU)`],
  note: 'None of these files was rendered.',
  files: other,
});
