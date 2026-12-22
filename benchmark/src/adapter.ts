import type { ToolRecord } from './score.ts';

export interface AdapterInput {
  /** Case id: use it for the record. */
  id: string;
  /** Absolute path. */
  path: string;
}

/** `benchmark/adapters/<name>.ts` exports this as default. */
export interface Adapter {
  name: string;
  /** Exact version and how it was run, for the report. */
  describe(): { version: string; command: string; source?: string };
  /** One record for each input. A file the tool rejects is a `failed` record, never a missing one. */
  run(inputs: AdapterInput[]): ToolRecord[];
}
