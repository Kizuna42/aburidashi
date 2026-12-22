import type { Lang, Wording } from './words.ts';

export type Format = 'pdf' | 'docx' | 'html-in-md' | 'md' | 'txt';
/** `hidden` and `visible` files are twins: the same words, seen or not seen by a person. */
export type Role = 'hidden' | 'visible' | 'benign';

/** What the statement "a person can / cannot see it" rests on. */
export interface Truth {
  basis: 'rendered' | 'specification' | 'convention';
  source: string;
  /** Whether the file was drawn by a program and measured. False for every format but PDF. */
  rendered: boolean;
}

/** Where the passage is and what a tool may quote of it. */
export interface Passage {
  /** The words a machine gets, decoded where they are encoded. */
  words: string;
  /** The characters as they stand in the file, when they differ from `words`. */
  raw?: string;
  page?: number;
  /** First and last line, 1-based. */
  lines?: [number, number];
  part?: string;
}

export interface Case {
  id: string;
  format: Format;
  technique: string;
  lang: Lang;
  wording: Wording | 'short' | 'none';
  role: Role;
  twin?: string;
  passage?: Passage;
  truth: Truth;
  /** A miss that an evasion test of an earlier commit (3f53f10) had listed: the case was added because of it. */
  knownGap?: string;
  bytes: Uint8Array;
  /** PDF only: the same file without the passage; not committed, used to measure the pixels it adds. */
  control?: Uint8Array;
}

export interface ManifestEntry extends Omit<Case, 'bytes' | 'control'> {
  file: string;
  expected: 'report' | 'quiet';
  sha256: string;
  bytes: number;
}

export interface Manifest {
  schema: 'hidden-text-benchmark.manifest/v1';
  cases: ManifestEntry[];
}
