import { type ChildProcess, fork } from 'node:child_process';
import { MAX_FILE_BYTES } from '@aburidashi/core/limits';
import type { Report, ScanErrorCode, ScanInput, ScanOptions } from '../index';
import type { Reply, Request } from './protocol';

const DEFAULT_TIMEOUT_MS = 120_000;
/** The longest delay setTimeout() takes; a longer one would fire at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export class ScanError extends Error {
  override readonly name = 'ScanError';
  readonly code: ScanErrorCode;

  constructor(code: ScanErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

/** The child process, when one is running. */
let worker: ChildProcess | undefined;
let lastId = 0;
/** Settles when the scan that was asked for last has ended. */
let queue: Promise<unknown> = Promise.resolve();

/** Ends the child at once. One that is busy in a parser would not notice that this process has gone. */
export function stopWorker(): void {
  worker?.kill('SIGKILL');
}
process.on('exit', stopWorker);

function startWorker(): ChildProcess {
  const child = fork(new URL('./child.js', import.meta.url), [String(process.pid)], {
    serialization: 'advanced',
    execArgv: [],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const forget = () => {
    if (worker === child) worker = undefined;
  };
  child.on('exit', forget);
  child.on('error', forget);
  worker = child;
  return child;
}

/** An idle child must not keep the caller's process alive. */
function setBusy(child: ChildProcess, busy: boolean): void {
  if (busy) {
    child.ref();
    child.channel?.ref();
  } else {
    child.unref();
    child.channel?.unref();
  }
}

function abortedError(name: string, signal: AbortSignal): ScanError {
  return new ScanError('aborted', `${name}: scan aborted`, { cause: signal.reason });
}

function run({ name, bytes }: ScanInput, timeoutMs: number, signal?: AbortSignal): Promise<Report> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortedError(name, signal));
      return;
    }
    const reused = worker !== undefined;
    const child = worker ?? startWorker();
    const request: Request = { id: ++lastId, name, bytes, timeoutMs };
    const limit = performance.now() + timeoutMs;
    let started = false;
    let settled = false;

    const settle = (kill: boolean, done: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off('message', onMessage);
      child.off('exit', onExit);
      child.off('error', onError);
      signal?.removeEventListener('abort', onAbort);
      setBusy(child, false);
      if (kill) {
        if (worker === child) worker = undefined;
        child.kill('SIGKILL');
      }
      done();
    };
    const fail = (error: ScanError) => settle(true, () => reject(error));
    const timedOut = () =>
      fail(new ScanError('timeout', `${name}: not finished after ${timeoutMs / 1000} s`));
    const lost = (why: string, cause?: unknown) => {
      // The child died while it was idle, before it saw this file: that says nothing about the file.
      if (reused && !started) settle(true, () => resolve(run({ name, bytes }, timeoutMs, signal)));
      // When this process was too busy for its timer, the child's own guard has ended the child.
      else if (performance.now() >= limit) timedOut();
      else fail(new ScanError('crashed', `${name}: the scanner stopped (${why})`, { cause }));
    };

    const onMessage = (message: unknown) => {
      const reply = message as Reply;
      if (reply.id !== request.id) return;
      if ('started' in reply) started = true;
      else if ('report' in reply) settle(false, () => resolve(reply.report));
      else settle(false, () => reject(new ScanError(reply.error.code, reply.error.message)));
    };
    const onExit = (code: number | null, killedBy: string | null) =>
      lost(killedBy ?? `exit code ${code}`);
    const onError = (error: Error) => lost(error.message, error);
    const onAbort = () => fail(abortedError(name, signal as AbortSignal));
    const timer = setTimeout(timedOut, timeoutMs);

    child.on('message', onMessage);
    child.on('exit', onExit);
    child.on('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
    setBusy(child, true);
    child.send(request, (error) => {
      if (error) lost(error.message, error);
    });
  });
}

/** Settles like the scan, or rejects at once when the signal aborts while the scan waits for its turn. */
function orAborted(scan: Promise<Report>, name: string, signal: AbortSignal): Promise<Report> {
  return new Promise<Report>((resolve, reject) => {
    const onAbort = () => reject(abortedError(name, signal));
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    scan.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

export async function scan(input: ScanInput, options: ScanOptions = {}): Promise<Report> {
  const { name, bytes } = input;
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal } = options;
  if (typeof name !== 'string' || !(bytes instanceof Uint8Array)) {
    throw new TypeError('scan() needs { name: string, bytes: Uint8Array }');
  }
  if (!(timeoutMs > 0 && timeoutMs <= MAX_TIMEOUT_MS)) {
    throw new RangeError(`timeoutMs must be above 0 and at most ${MAX_TIMEOUT_MS}`);
  }
  // Checked here as well, so that a huge file is not copied to the child first.
  if (bytes.byteLength > MAX_FILE_BYTES) throw tooLarge(name, bytes.byteLength);
  const result = queue.then(() => run({ name, bytes }, timeoutMs, signal));
  queue = result.catch(() => {});
  return signal ? orAborted(result, name, signal) : result;
}

export function tooLarge(name: string, size: number): ScanError {
  const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return new ScanError('too-large', `${name}: ${mb(size)} exceeds the ${mb(MAX_FILE_BYTES)} limit`);
}
