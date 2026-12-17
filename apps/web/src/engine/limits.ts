/**
 * Limits the UI checks before it loads the engine. Kept apart from engine/index.ts so that importing them
 * does not pull the parsers into the entry chunk.
 */

/** Largest file accepted per scan (DESIGN.md §1). */
export const MAX_FILE_BYTES = 30 * 1024 * 1024;
