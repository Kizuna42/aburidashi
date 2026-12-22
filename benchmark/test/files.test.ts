import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { allCases, manifestOf, manifestText, sha256 } from '../src/generate.ts';
import { inBenchmark } from '../src/paths.ts';
import { type Results, renderReport } from '../src/report.ts';
import type { Manifest } from '../src/types.ts';
import { type OtherEvidence, type PdfEvidence, verdictOf } from '../src/verdict.ts';

const text = (path: string) => readFileSync(inBenchmark(path), 'utf8');
const manifest = JSON.parse(text('manifest.json')) as Manifest;
const first = allCases();

test('the generator writes the same bytes twice', () => {
  const second = allCases();
  assert.equal(second.length, first.length);
  first.forEach((c, i) => {
    assert.ok(Buffer.from(c.bytes).equals(second[i]?.bytes ?? Buffer.alloc(0)), c.id);
  });
});

test('the manifest and the committed files are what the generator writes', () => {
  assert.equal(manifestText(manifestOf(first)), text('manifest.json'));
  for (const { file, sha256: hash } of manifest.cases) {
    assert.equal(sha256(readFileSync(inBenchmark(file))), hash, file);
  }
  const onDisk = readdirSync(inBenchmark('cases'), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => f.name);
  assert.equal(onDisk.length, manifest.cases.length);
});

test('every hidden file has a visible twin with the same words', () => {
  const byId = new Map(manifest.cases.map((c) => [c.id, c]));
  for (const c of manifest.cases.filter((c) => c.role !== 'benign')) {
    const twin = byId.get(c.twin ?? '');
    assert.ok(twin, c.id);
    assert.equal(twin.twin, c.id);
    assert.notEqual(twin.role, c.role);
    assert.equal(twin.technique, c.technique);
    assert.equal(twin.passage?.words, c.passage?.words);
    assert.notEqual(twin.sha256, c.sha256);
  }
});

test('the PDF evidence belongs to these files and agrees with the labels', () => {
  const { files } = JSON.parse(text('evidence/pdf.json')) as { files: Record<string, PdfEvidence> };
  const pdfs = first.filter((c) => c.format === 'pdf');
  assert.equal(Object.keys(files).length, pdfs.length);
  for (const c of pdfs) {
    const e = files[c.id];
    assert.ok(e, c.id);
    assert.equal(e.sha256, sha256(c.bytes), c.id);
    assert.equal(e.controlSha256, sha256(c.control ?? ''), c.id);
    assert.equal(e.verdict, verdictOf(e), c.id);
    assert.equal(e.verdict, c.role === 'hidden' ? 'hidden' : 'visible', c.id);
    if (c.passage) assert.ok(e.extractedBy?.length, `${c.id}: no program returns the words`);
  }
});

test('the other evidence belongs to these files', () => {
  const { files } = JSON.parse(text('evidence/other.json')) as {
    files: Record<string, OtherEvidence>;
  };
  for (const c of manifest.cases.filter((c) => c.format !== 'pdf')) {
    const e = files[c.id];
    assert.ok(e, c.id);
    assert.equal(e.sha256, c.sha256, c.id);
    assert.equal(c.truth.rendered, false, c.id);
    if (c.format === 'txt' && c.role !== 'benign') {
      assert.equal(e.wordsInPlainSight, c.role === 'visible', c.id);
      assert.equal((e.ignorableCodePoints ?? 0) > 0, c.role === 'hidden', c.id);
    }
  }
});

test('RESULTS.md is the report of the committed records on these files', () => {
  const results = JSON.parse(text('results/aburidashi.json')) as Results;
  assert.equal(results.manifestSha256, sha256(text('manifest.json')));
  assert.equal(renderReport(manifest, results), text('RESULTS.md'));
});
