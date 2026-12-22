import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';
import { CLI, folder, HIDDEN } from './helpers';

/**
 * Loaded into every process of a run. The scanner stops in an endless synchronous loop as soon as it has a file, like
 * a parser that hangs. It writes its process id first, and again as long as it runs. NO_GUARD takes away its own
 * guard, so that only the parent can end it.
 */
const PRELOAD = `
import { renameSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import threads from 'node:worker_threads';
if (process.send && threads.isMainThread) {
  process.send = () => {
    for (let next = 0; ; ) {
      if (Date.now() < next) continue;
      next = Date.now() + 100;
      writeFileSync('pid.new', String(process.pid));
      renameSync('pid.new', 'pid');
    }
  };
  if (process.env.NO_GUARD) {
    threads.Worker = class { postMessage() {} unref() {} };
    syncBuiltinESMExports();
  }
}`;

const LIBRARY = JSON.stringify(new URL('../dist/index.js', import.meta.url));
/** Starts a scan, waits until the scanner is stuck, and goes on with `then`. */
const library = (then: string, options = '{}') => `
import { existsSync, statSync } from 'node:fs';
import { scan } from ${LIBRARY};
scan({ name: 'a.md', bytes: new TextEncoder().encode('text') }, ${options}).catch((error) => console.log(error.code));
while (!existsSync('pid')) await new Promise((r) => setTimeout(r, 20));
${then}`;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until<T>(what: string, get: () => Promise<T | undefined> | T | undefined) {
  for (let i = 0; i < 400; i++) {
    const value = await get();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waited in vain: ${what}`);
}

/** A process whose scanner is stuck. */
async function stuck(args: string[], guard: boolean, script = '') {
  const dir = await folder({ 'a.md': HIDDEN, 'preload.mjs': PRELOAD, 'run.mjs': script });
  const env = {
    ...process.env,
    NODE_OPTIONS: `--import=${pathToFileURL(join(dir, 'preload.mjs'))}`,
    ...(guard ? {} : { NO_GUARD: '1' }),
  };
  const parent = spawn(process.execPath, args, {
    cwd: dir,
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let stdout = '';
  parent.stdout.setEncoding('utf8').on('data', (text) => (stdout += text));
  const ended = new Promise((resolve) => {
    parent.on('close', (code, signal) => resolve(signal ?? code));
  });
  const scanner = Number(
    await until('a stuck scanner', () => readFile(join(dir, 'pid'), 'utf8').catch(() => '')),
  );
  onTestFinished(() => {
    parent.kill('SIGKILL');
    if (alive(scanner)) process.kill(scanner, 'SIGKILL');
  });
  return {
    parent,
    ended,
    stdout: () => stdout,
    gone: () => until('the scanner to end', () => !alive(scanner)),
  };
}

describe('a scanner that is stuck in synchronous code ends', () => {
  it.each(['SIGTERM', 'SIGINT', 'SIGHUP'] as const)(
    'when the command gets %s, which also ends the command',
    async (signal) => {
      const { parent, ended, gone } = await stuck([CLI, 'a.md'], false);
      parent.kill(signal);
      expect(await ended).toBe(signal);
      await gone();
    },
  );

  it('when a program that uses the library calls process.exit()', async () => {
    const { ended, gone } = await stuck(['run.mjs'], false, library('process.exit(0);'));
    expect(await ended).toBe(0);
    await gone();
  });

  it.each([
    ['the command', [CLI, 'a.md'], 'SIGKILL'],
    ['a program that uses the library', ['run.mjs'], 'SIGTERM'],
  ] as const)('when %s is killed without a chance to act', async (_, args, signal) => {
    const { parent, ended, gone } = await stuck([...args], true, library(''));
    parent.kill(signal);
    expect(await ended).toBe(signal);
    await gone();
  });

  it('after its time limit when the calling process is too busy to stop it', async () => {
    const busy = `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 8_000);
console.log(Date.now() - statSync('pid').mtimeMs > 2_000 ? 'ended' : 'still running');`;
    const script = library(busy, '{ timeoutMs: 500 }');
    const { ended, stdout } = await stuck(['run.mjs'], true, script);
    expect(await ended).toBe(0);
    expect(stdout()).toBe('ended\ntimeout\n');
  });
});
