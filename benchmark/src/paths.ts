import { fileURLToPath } from 'node:url';

/** Absolute path of something in benchmark/. */
export const inBenchmark = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
