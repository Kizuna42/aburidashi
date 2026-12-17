import type { FileKind, ScanResult, Settings } from '@aburidashi/core';

export interface ScanProgress {
  stage: 'read' | 'hash' | 'parse' | 'render' | 'analyze' | 'done';
  page?: number;
  pages?: number;
}

export interface ScanOptions {
  settings: Settings;
  signal?: AbortSignal;
  onProgress?: (p: ScanProgress) => void;
}

export interface ScanInput {
  name: string;
  bytes: Uint8Array;
}

/** Detects the kind by magic bytes first (%PDF-, PK zip with word/document.xml), then by extension. */
export function detectKind(name: string, bytes: Uint8Array): FileKind | null {
  throw new Error('not implemented');
}

/**
 * Scans one file entirely in the browser and returns a finalized ScanResult (core.finalizeScan).
 * pdf → engine/pdf.ts, docx → core.scanDocx, md/txt → core.scanTextLike, html → engine/html.ts.
 * Never performs network requests except same-origin static assets (pdf.js worker, cmaps, fonts).
 */
export async function scanFile(input: ScanInput, opts: ScanOptions): Promise<ScanResult> {
  throw new Error('not implemented');
}
