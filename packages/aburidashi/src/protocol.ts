import type { Report, ScanErrorCode } from '../index';

/** Parent to child. */
export interface Request {
  id: number;
  name: string;
  bytes: Uint8Array;
  timeoutMs: number;
}

/** Child to parent: `started` as soon as a request arrives, then one of the other two. */
export type Reply =
  | { id: number; started: true }
  | { id: number; report: Report }
  | { id: number; error: { code: ScanErrorCode; message: string } };
