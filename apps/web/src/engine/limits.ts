/**
 * Limits the UI checks before it loads the engine. Kept apart from engine/index.ts so that importing them
 * does not pull the parsers into the entry chunk.
 */
export { MAX_FILE_BYTES } from '@aburidashi/core/limits';
