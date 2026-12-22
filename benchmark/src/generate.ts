import { createHash } from 'node:crypto';
import { docxCases } from './cases-docx.ts';
import { pdfCases } from './cases-pdf.ts';
import { textCases } from './cases-text.ts';
import type { Case, Format, Manifest, ManifestEntry } from './types.ts';

const EXTENSION: Record<Format, string> = {
  pdf: 'pdf',
  docx: 'docx',
  'html-in-md': 'md',
  md: 'md',
  txt: 'txt',
};

export const sha256 = (bytes: Uint8Array | string) =>
  createHash('sha256').update(bytes).digest('hex');

export function allCases(): Case[] {
  const seen = new Set<string>();
  return [...pdfCases(), ...docxCases(), ...textCases()].map((c) => {
    const id = `${c.format}/${c.id}`;
    if (seen.has(id)) throw new Error(`two cases are called ${id}`);
    seen.add(id);
    return { ...c, id, twin: c.twin && `${c.format}/${c.twin}` };
  });
}

export const fileOf = (c: Pick<Case, 'id' | 'format'>) => `cases/${c.id}.${EXTENSION[c.format]}`;

export function manifestOf(cases: Case[]): Manifest {
  return {
    schema: 'hidden-text-benchmark.manifest/v1',
    cases: cases.map(
      ({ bytes, control: _, ...c }): ManifestEntry => ({
        ...c,
        file: fileOf(c),
        expected: c.role === 'hidden' ? 'report' : 'quiet',
        sha256: sha256(bytes),
        bytes: bytes.length,
      }),
    ),
  };
}

export const manifestText = (manifest: Manifest) => `${JSON.stringify(manifest, null, 2)}\n`;
