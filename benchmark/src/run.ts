/**
 * Runs one tool on all files and writes results/<tool>.json and, for aburidashi, RESULTS.md:
 *   node packages/aburidashi/build.mjs && node benchmark/src/run.ts [adapter]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, platform, release } from 'node:os';
import type { Adapter } from './adapter.ts';
import { sha256 } from './generate.ts';
import { inBenchmark } from './paths.ts';
import { type Results, renderReport } from './report.ts';
import type { Manifest } from './types.ts';

const name = process.argv[2] ?? 'aburidashi';
if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`"${name}" is not the name of an adapter`);
const { default: adapter } = (await import(`../adapters/${name}.ts`)) as { default: Adapter };

const manifestBytes = readFileSync(inBenchmark('manifest.json'));
const manifest = JSON.parse(manifestBytes.toString()) as Manifest;
for (const { file, sha256: expected } of manifest.cases) {
  if (sha256(readFileSync(inBenchmark(file))) !== expected) {
    throw new Error(`${file} differs from the manifest: run gen.ts`);
  }
}
const tools = (file: string) =>
  (JSON.parse(readFileSync(inBenchmark(`evidence/${file}`), 'utf8')) as { tools: string[] }).tools;

const records = adapter.run(manifest.cases.map((c) => ({ id: c.id, path: inBenchmark(c.file) })));
const results: Results = {
  schema: 'hidden-text-benchmark.results/v1',
  tool: { name: adapter.name, ...adapter.describe() },
  environment: {
    date: new Date().toISOString().slice(0, 10),
    node: process.versions.node,
    os: `${platform()} ${release()} ${arch()}`,
  },
  manifestSha256: sha256(manifestBytes),
  evidenceTools: [...tools('pdf.json'), ...tools('other.json')],
  records,
};
const report = renderReport(manifest, results);
mkdirSync(inBenchmark('results'), { recursive: true });
writeFileSync(inBenchmark(`results/${name}.json`), `${JSON.stringify(results, null, 2)}\n`);
const out = name === 'aburidashi' ? 'RESULTS.md' : `results/${name}.md`;
writeFileSync(inBenchmark(out), report);
console.log(`benchmark/${out}`);
