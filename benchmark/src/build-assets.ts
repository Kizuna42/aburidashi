/**
 * One-off: rebuilds assets/. Its output is committed, and the generator only reads that, because font subsetting
 * and page rendering may change with the version of the tool. Needs `pnpm install` and poppler's pdftoppm.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asset, writePbm } from './assets.ts';
import { scanSource } from './cases-pdf.ts';
import { BENIGN, BODY, DECOY, type Lang, PASSAGES, TITLE } from './words.ts';

const require = createRequire(new URL('../../tools/fixtures/package.json', import.meta.url));
const subsetFont = require('subset-font') as (
  font: Buffer,
  text: string,
  options: typeof SUBSET,
) => Promise<Buffer>;
const SUBSET = { targetFormat: 'truetype', noLayoutClosure: true } as const;
const source = readFileSync(
  require.resolve('@expo-google-fonts/noto-sans-jp/400Regular/NotoSansJP_400Regular.ttf'),
);

mkdirSync(asset(''), { recursive: true });

const strings = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : value && typeof value === 'object'
      ? Object.values(value).map(strings).join('')
      : '';
const ascii = String.fromCharCode(...Array.from({ length: 95 }, (_, i) => 32 + i));
const japanese = strings([BENIGN, BODY.ja, DECOY.ja, PASSAGES.ja, TITLE.ja]);
writeFileSync(asset('sans-en.ttf'), await subsetFont(source, ascii, SUBSET));
writeFileSync(
  asset('sans-ja.ttf'),
  await subsetFont(source, [...new Set(ascii + japanese)].sort().join(''), SUBSET),
);
writeFileSync(
  asset('OFL.txt'),
  readFileSync(require.resolve('@expo-google-fonts/noto-sans-jp/LICENSE_FONT')),
);

const dir = mkdtempSync(join(tmpdir(), 'bench-assets-'));
try {
  for (const lang of ['en', 'ja'] as Lang[]) {
    for (const kind of ['none', 'direct', 'plain'] as const) {
      const pdf = join(dir, 'page.pdf');
      writeFileSync(pdf, scanSource(lang, kind === 'none' ? undefined : PASSAGES[lang][kind]));
      const pgm = execFileSync('pdftoppm', ['-r', '150', '-gray', pdf], { maxBuffer: 1 << 26 });
      writeFileSync(asset(`scan-${lang}-${kind}.pbm`), writePbm(pgm));
    }
  }
} finally {
  rmSync(dir, { recursive: true });
}
