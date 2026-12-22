import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('.', import.meta.url));

/** Bundles the workspace code. The published dependencies stay imports, so npm installs and dedupes them. */
export function bundle(options = {}) {
  return build({
    absWorkingDir: root,
    entryPoints: ['src/index.ts', 'src/cli.ts', 'src/child.ts', 'src/guard.ts'],
    outdir: 'dist',
    bundle: true,
    splitting: true,
    // In dist/ itself: src/scan.ts finds child.js next to its own file, whichever chunk it lands in; so does child.ts guard.js.
    chunkNames: '[name]-[hash]',
    format: 'esm',
    platform: 'node',
    target: 'node22.13',
    external: ['@napi-rs/canvas', '@xmldom/xmldom', 'jszip', 'pdfjs-dist'],
    // Otherwise esbuild also reads a tsconfig.json from any directory above the repository.
    tsconfig: 'tsconfig.json',
    metafile: true,
    logLevel: 'warning',
    ...options,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { rm } = await import('node:fs/promises');
  await rm(new URL('dist', import.meta.url), { recursive: true, force: true });
  await bundle();
}
