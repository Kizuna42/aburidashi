/** The scanning process. A hang or a native crash in a parser ends this process and not the caller's. */
import { Worker } from 'node:worker_threads';
import { DEFAULT_SETTINGS, scanTextLike } from '@aburidashi/core';
import { toReportV1 } from '@aburidashi/core/report';
import { createScanFile, type Engines, ScanError } from '@aburidashi/core/scan-file';
import type { Report } from '../index';
import type { Reply, Request } from './protocol';

const guard = new Worker(new URL('./guard.js', import.meta.url), {
  workerData: Number(process.argv[2]),
});
guard.unref();

let pdf: Promise<Engines['pdf']> | undefined;

/** Loads pdf.js and canvas for the first PDF. When one cannot load, the scan fails; there is no lesser mode. */
function pdfEngine(): Promise<Engines['pdf']> {
  pdf ??= Promise.all([import('./node-host'), import('@aburidashi/core/pdf-engine')]).then(
    ([{ nodeHost }, { createPdfScanner }]) => createPdfScanner(nodeHost),
  );
  return pdf;
}

const scanFile = createScanFile({
  pdf: async (bytes, o) => (await pdfEngine())(bytes, o),
  docx: async (bytes) => (await import('@aburidashi/core/docx')).scanDocx(bytes),
  text: scanTextLike,
});

/** Unlike the web app there is no tab to freeze, so every page the engine reads is rendered. */
const settings = { ...DEFAULT_SETTINGS, maxPerceptionPages: 1_000 };

function reply(message: Reply): void {
  process.send?.(message);
}

async function handle({ id, name, bytes, timeoutMs }: Request): Promise<void> {
  guard.postMessage(timeoutMs);
  reply({ id, started: true });
  try {
    // Advanced serialization delivers a Buffer, which pdf.js refuses.
    const result = await scanFile({ name, bytes: new Uint8Array(bytes) }, { settings });
    const report = toReportV1(result, {
      redact: false,
      generatedAt: new Date().toISOString(),
      lang: 'en',
    });
    // toReportV1 always sets the summary fields that are optional for old reports.
    reply({ id, report: report as Report });
  } catch (error) {
    const code = error instanceof ScanError ? error.code : 'parse-failed';
    reply({ id, error: { code, message: error instanceof Error ? error.message : String(error) } });
  } finally {
    guard.postMessage(Number.POSITIVE_INFINITY);
  }
}

process.on('message', (request) => void handle(request as Request));
process.on('disconnect', () => process.exit());
