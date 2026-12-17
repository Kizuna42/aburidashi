import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNetworkMonitor, type NetworkSnapshot } from './network';

const ORIGIN = 'https://aburidashi.example';

interface FakeEntry {
  name: string;
  entryType: string;
  startTime: number;
  transferSize: number;
  encodedBodySize: number;
}

const entry = (name: string, startTime: number, transferSize = 100, encodedBodySize = 80) =>
  ({ name, entryType: 'resource', startTime, transferSize, encodedBodySize }) satisfies FakeEntry;

describe('createNetworkMonitor', () => {
  let deliver: ((entries: FakeEntry[]) => void) | undefined;
  let buffered: FakeEntry[] = [];
  let now = 1000;

  beforeEach(() => {
    deliver = undefined;
    buffered = [];
    now = 1000;
    vi.stubGlobal('location', { origin: ORIGIN });
    class FakeObserver {
      static readonly supportedEntryTypes = ['resource'];
      constructor(cb: (list: { getEntries(): FakeEntry[] }) => void) {
        deliver = (entries) => cb({ getEntries: () => entries });
      }
      observe(): void {}
    }
    vi.stubGlobal('PerformanceObserver', FakeObserver);
    vi.spyOn(performance, 'getEntriesByType').mockImplementation(
      () => buffered as unknown as PerformanceEntryList,
    );
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('counts the page load already buffered, ignoring data: and blob: URLs', () => {
    buffered = [
      entry(`${ORIGIN}/assets/a.js`, 5),
      entry(`${ORIGIN}/pdfjs/pdf.worker.min.mjs`, 6, 0, 500),
      entry('data:image/png;base64,AAA', 7),
      entry(`blob:${ORIGIN}/123`, 8),
    ];
    expect(createNetworkMonitor().snapshot()).toEqual({
      external: 0,
      externalBytes: 0,
      sameOrigin: 2,
      sameOriginBytes: 600,
      externalUrls: [],
    });
  });

  it('notifies on new requests once each and keeps the 20 latest external URLs', () => {
    const monitor = createNetworkMonitor();
    const got: NetworkSnapshot[] = [];
    monitor.subscribe((s) => got.push(s));
    deliver?.([entry('https://fonts.example/x.woff2', 20, 0, 0)]);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({
      external: 1,
      externalBytes: 0,
      externalUrls: ['https://fonts.example/x.woff2'],
    });
    // The same entry seen again, and a data: URL, change nothing and do not notify.
    deliver?.([entry('https://fonts.example/x.woff2', 20, 0, 0), entry('data:x', 21)]);
    expect(got).toHaveLength(1);
    for (let i = 0; i < 25; i++) deliver?.([entry(`https://evil.example/${i}`, 30 + i)]);
    const s = monitor.snapshot();
    expect(s.external).toBe(26);
    expect(s.externalUrls).toHaveLength(20);
    expect(s.externalUrls[19]).toBe('https://evil.example/24');
    s.externalUrls.push('mutate');
    expect(monitor.snapshot().externalUrls).toHaveLength(20);
  });

  it('reset() starts a new count and ignores entries that started before it', () => {
    const monitor = createNetworkMonitor();
    const got: NetworkSnapshot[] = [];
    const unsubscribe = monitor.subscribe((s) => got.push(s));
    deliver?.([entry('https://evil.example/early', 20)]);
    now = 5000;
    monitor.reset();
    expect(got.at(-1)).toEqual({
      external: 0,
      externalBytes: 0,
      sameOrigin: 0,
      sameOriginBytes: 0,
      externalUrls: [],
    });
    deliver?.([
      entry('https://evil.example/late-old', 4000),
      entry(`${ORIGIN}/samples/a.pdf`, 5001),
    ]);
    expect(monitor.snapshot()).toMatchObject({ external: 0, sameOrigin: 1 });
    unsubscribe();
    const n = got.length;
    deliver?.([entry(`${ORIGIN}/b`, 6000)]);
    expect(got).toHaveLength(n);
    expect(monitor.snapshot().sameOrigin).toBe(2);
  });

  it('works without PerformanceObserver', () => {
    vi.stubGlobal('PerformanceObserver', undefined);
    buffered = [entry('https://evil.example/x', 1)];
    const monitor = createNetworkMonitor();
    expect(monitor.snapshot().external).toBe(1);
    expect(deliver).toBeUndefined();
  });
});
