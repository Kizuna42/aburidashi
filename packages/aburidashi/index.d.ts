export type Severity = 'critical' | 'high' | 'medium' | 'info';

export interface ScanInput {
  /** File name or path. The format is taken from its extension when the bytes do not tell. */
  name: string;
  bytes: Uint8Array;
}

export interface ScanOptions {
  /** Time limit of this scan in milliseconds, without the time it waits for its turn. Default: 120,000. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type ScanErrorCode =
  'unsupported' | 'too-large' | 'parse-failed' | 'timeout' | 'aborted' | 'crashed';

export class ScanError extends Error {
  constructor(code: ScanErrorCode, message: string, options?: { cause?: unknown });
  readonly name: 'ScanError';
  readonly code: ScanErrorCode;
}

export interface Finding {
  /** Unique within one report. */
  id: string;
  technique: string;
  severity: Severity;
  /** How sure it is that a person cannot see the text. */
  hiddenness: 'certain' | 'likely' | 'possible';
  /** 0 to 100, higher is more dangerous. */
  score: number;
  /** `page` (PDF), `line` and `column` (text formats), `part` and others, where they apply. */
  location: Record<string, unknown>;
  /** The text as a machine reads it. It is untrusted and may hold invisible or control characters. */
  text: string;
  /** The payload of an encoding such as tag characters. Untrusted too. */
  decoded?: string;
  phraseCategories: string[];
  phraseRules?: string[];
  notes: string[];
  evidence?: { method: string; metrics: Record<string, string | number | boolean> }[];
}

export interface Report {
  schema: 'aburidashi.report/v1';
  engine: string;
  generatedAt: string;
  file: { name: string; size: number; kind: string; sha256: string };
  summary: {
    counts: Record<Severity, number>;
    aiOnlyChars: number;
    totalChars: number;
    /** false when a check did not cover the whole file. No finding then says little about the rest. */
    complete: boolean;
    incompleteChecks: string[];
  };
  findings: Finding[];
  coverage: { check: string; status: string; detail?: string }[];
  disclaimer: string;
}

/**
 * Scans one PDF, DOCX, Markdown or plain-text file of at most 30 MB for text that a machine reads and a person
 * cannot see. Rejects with a ScanError when the file could not be scanned. HTML is 'unsupported': it needs a
 * browser.
 *
 * The work happens in a child process that is reused, one file at a time; further calls wait for their turn.
 */
export function scan(input: ScanInput, options?: ScanOptions): Promise<Report>;
