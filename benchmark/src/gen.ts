/** Writes cases/ and manifest.json: node benchmark/src/gen.ts */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { allCases, fileOf, manifestOf, manifestText } from './generate.ts';
import { inBenchmark } from './paths.ts';

const cases = allCases();
rmSync(inBenchmark('cases'), { recursive: true, force: true });
for (const c of cases) {
  const path = inBenchmark(fileOf(c));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, c.bytes);
}
writeFileSync(inBenchmark('manifest.json'), manifestText(manifestOf(cases)));
console.log(`${cases.length} files, ${cases.reduce((n, c) => n + c.bytes.length, 0)} bytes`);
