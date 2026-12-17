/**
 * Regenerates the demo samples into apps/web/public/samples (or the directory given as the first argument).
 * Output is deterministic: run it twice and the bytes are identical (verify.ts checks this).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildAll, SAMPLES_DIR } from './build.ts';

const outDir = resolve(process.argv[2] ?? SAMPLES_DIR);
mkdirSync(outDir, { recursive: true });
for (const [name, bytes] of await buildAll()) {
  writeFileSync(join(outDir, name), bytes);
  const sha = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  console.log(`${name.padEnd(22)} ${String(bytes.length).padStart(8)} B  sha256 ${sha}`);
}
console.log(`→ ${outDir}`);
