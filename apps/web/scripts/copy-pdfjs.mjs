/**
 * Prepares apps/web/public for dev, build and preview:
 * - copies pdf.js' worker and runtime data (CMaps, standard fonts, wasm decoders, ICC profiles) into
 *   public/pdfjs/, so the app serves them same-origin under the CSP;
 * - writes public/_headers from security-headers.mjs.
 * Idempotent: a version stamp skips the copy when pdfjs-dist has not changed. Run directly with
 * `node scripts/copy-pdfjs.mjs`; vite.config.ts also calls it on every dev server start and build.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderHeadersFile } from './security-headers.mjs';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_PUBLIC_DIR = join(WEB_ROOT, 'public');
const REQUIRED = ['build/pdf.worker.min.mjs', 'cmaps', 'standard_fonts', 'wasm'];
const OPTIONAL = ['iccs'];
const STAMP = '.version';

function pdfjsRoot() {
  const require = createRequire(join(WEB_ROOT, 'package.json'));
  return dirname(require.resolve('pdfjs-dist/package.json'));
}

/** Copies the pdf.js runtime assets into <publicDir>/pdfjs/ unless the same version is already there. */
export function copyPdfjs(publicDir = DEFAULT_PUBLIC_DIR) {
  const root = pdfjsRoot();
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const assets = [...REQUIRED, ...OPTIONAL.filter((a) => existsSync(join(root, a)))];
  const target = join(publicDir, 'pdfjs');
  const stamp = join(target, STAMP);
  const current =
    existsSync(stamp) &&
    readFileSync(stamp, 'utf8') === version &&
    assets.every((a) => existsSync(join(target, basename(a))));
  if (current) return { version, copied: false };

  for (const asset of REQUIRED) {
    if (!existsSync(join(root, asset))) throw new Error(`pdfjs-dist ${version} has no ${asset}`);
  }
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const asset of assets) {
    cpSync(join(root, asset), join(target, basename(asset)), { recursive: true });
  }
  writeFileSync(stamp, version);
  return { version, copied: true };
}

/** Writes <publicDir>/_headers; returns false when it was already up to date. */
export function writeHeadersFile(publicDir = DEFAULT_PUBLIC_DIR) {
  const file = join(publicDir, '_headers');
  const content = renderHeadersFile();
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return false;
  writeFileSync(file, content);
  return true;
}

export function preparePublic(publicDir = DEFAULT_PUBLIC_DIR) {
  return { pdfjs: copyPdfjs(publicDir), headersWritten: writeHeadersFile(publicDir) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { pdfjs, headersWritten } = preparePublic();
  console.log(
    `pdfjs-dist ${pdfjs.version}: ${pdfjs.copied ? 'copied to' : 'already in'} public/pdfjs/; ` +
      `public/_headers ${headersWritten ? 'written' : 'up to date'}`,
  );
}
