export interface NetworkSnapshot {
  /** Requests to origins other than location.origin since the monitor started. */
  external: number;
  externalBytes: number;
  /** Same-origin requests since the monitor started (app assets, samples). */
  sameOrigin: number;
  sameOriginBytes: number;
  /** Up to 20 most recent external URLs (should stay empty). */
  externalUrls: string[];
}

const MAX_EXTERNAL_URLS = 20;

function emptySnapshot(): NetworkSnapshot {
  return { external: 0, externalBytes: 0, sameOrigin: 0, sameOriginBytes: 0, externalUrls: [] };
}

/** data:, blob: and about: URLs are resolved in memory and never reach the network. */
function originOf(url: string): string | null {
  if (!/^https?:/i.test(url)) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * PerformanceObserver('resource', buffered) based monitor. Counts every resource entry after start().
 * subscribe() notifies on every change. Must not itself cause requests.
 *
 * The monitor starts when created and first counts the entries already in the resource timing buffer
 * (the page's own load), then every new entry. reset() restarts the count from that moment. Only the
 * current document's timeline is visible: requests made inside workers or iframes are not counted here
 * (the CSP's connect-src 'self' is what actually blocks them).
 */
export function createNetworkMonitor(): {
  snapshot(): NetworkSnapshot;
  subscribe(cb: (s: NetworkSnapshot) => void): () => void;
  reset(): void;
} {
  const ownOrigin = globalThis.location?.origin;
  const listeners = new Set<(s: NetworkSnapshot) => void>();
  const seen = new Set<string>();
  let state = emptySnapshot();
  let since = 0;

  const snapshot = (): NetworkSnapshot => ({ ...state, externalUrls: [...state.externalUrls] });

  const notify = () => {
    for (const listener of listeners) listener(snapshot());
  };

  const count = (entry: PerformanceResourceTiming): boolean => {
    const origin = originOf(entry.name);
    if (origin === null) return false;
    const bytes = entry.transferSize || entry.encodedBodySize || 0;
    if (origin === ownOrigin) {
      state.sameOrigin++;
      state.sameOriginBytes += bytes;
    } else {
      state.external++;
      state.externalBytes += bytes;
      state.externalUrls = [...state.externalUrls, entry.name].slice(-MAX_EXTERNAL_URLS);
    }
    return true;
  };

  const record = (entries: readonly PerformanceEntry[]) => {
    let changed = false;
    for (const entry of entries) {
      if (entry.entryType !== 'resource' || entry.startTime < since) continue;
      const key = `${entry.startTime} ${entry.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (count(entry as PerformanceResourceTiming)) changed = true;
    }
    if (changed) notify();
  };

  if (typeof performance !== 'undefined') {
    record(performance.getEntriesByType('resource'));
  }
  if (
    typeof PerformanceObserver !== 'undefined' &&
    PerformanceObserver.supportedEntryTypes?.includes('resource')
  ) {
    new PerformanceObserver((list) => record(list.getEntries())).observe({ type: 'resource' });
  }

  return {
    snapshot,
    subscribe(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    reset() {
      since = performance.now();
      state = emptySnapshot();
      notify();
    },
  };
}
