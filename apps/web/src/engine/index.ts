import { scanTextLike } from '@aburidashi/core';
import { createScanFile } from '@aburidashi/core/scan-file';

export {
  detectKind,
  ScanError,
  type ScanErrorCode,
  type ScanInput,
  type ScanOptions,
  type ScanProgress,
} from '@aburidashi/core/scan-file';
export { MAX_FILE_BYTES } from './limits';

/**
 * Scans one file entirely in the browser and returns a finalized ScanResult (core.finalizeScan).
 * pdf → engine/pdf.ts, docx → core.scanDocx, md/txt → core.scanTextLike, html → engine/html.ts.
 * Never performs network requests except same-origin static assets (pdf.js worker, cmaps, fonts).
 */
export const scanFile = createScanFile({
  // Each parser loads only when a file of its kind is scanned.
  pdf: async (bytes, o) => (await import('./pdf')).scanPdf(bytes, o),
  docx: async (bytes) => (await import('@aburidashi/core/docx')).scanDocx(bytes),
  text: scanTextLike,
  html: async (html, o) => (await import('./html')).scanHtml(html, o),
});
