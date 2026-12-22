/**
 * A thread of the scanning process that ends the process when nobody else will. The parent does so when it exits or a
 * scan takes too long, but it may be killed or be too busy, and a parser in synchronous code never sees a disconnect.
 */
import { parentPort, workerData } from 'node:worker_threads';

const CHECK_MS = 500;
/** Leaves a timeout to the parent, which then reports it as one. */
const GRACE_MS = 2_000;

const parent: number = workerData;
let deadline = Number.POSITIVE_INFINITY;

function parentIsGone(): boolean {
  if (process.ppid !== parent) return true;
  try {
    // Windows keeps the id of a parent that has ended.
    process.kill(parent, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** The time limit of the scan that starts now, or Infinity when one has ended. */
parentPort?.on('message', (timeoutMs: number) => {
  deadline = performance.now() + timeoutMs + GRACE_MS;
});

setInterval(() => {
  // process.exit() would only end this thread.
  if (performance.now() > deadline || parentIsGone()) process.kill(process.pid, 'SIGKILL');
}, CHECK_MS);
