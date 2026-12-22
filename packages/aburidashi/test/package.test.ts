import { readFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { ENGINE_VERSION } from '@aburidashi/core';
import type * as Published from 'aburidashi';
import * as built from 'aburidashi';
import { expect, expectTypeOf, it } from 'vitest';
import { bundle } from '../build.mjs';
import type * as Source from '../src/index';

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

it('bundles workspace code only and imports nothing but its declared dependencies', async () => {
  const { metafile } = await bundle({ write: false });
  for (const input of Object.keys(metafile.inputs)) {
    expect(input).toMatch(/^(?:src|\.\.\/core\/src)\//);
  }
  const imported = Object.values(metafile.outputs)
    .flatMap((o) => o.imports.filter((i) => i.external).map((i) => i.path))
    .filter((path) => !isBuiltin(path))
    .map((path) => /^(?:@[^/]+\/)?[^/]+/.exec(path)?.[0]);
  expect([...new Set(imported)].sort()).toEqual(Object.keys(manifest.dependencies).sort());
});

it('has the version of the engine', () => {
  expect(manifest.version).toBe(ENGINE_VERSION);
});

it('pins every dependency', () => {
  for (const range of Object.values(manifest.dependencies))
    expect(range).toMatch(/^\d+\.\d+\.\d+$/);
});

it('exports what index.d.ts declares', () => {
  expect(Object.keys(built).sort()).toEqual(['ScanError', 'scan']);
  expectTypeOf<typeof Source.scan>().toEqualTypeOf<typeof Published.scan>();
  expectTypeOf<Source.ScanError['code']>().toEqualTypeOf<Published.ScanError['code']>();
  expectTypeOf<ConstructorParameters<typeof Source.ScanError>>().toEqualTypeOf<
    ConstructorParameters<typeof Published.ScanError>
  >();
});
