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

/**
 * PerformanceObserver('resource', buffered) based monitor. Counts every resource entry after start().
 * subscribe() notifies on every change. Must not itself cause requests.
 */
export function createNetworkMonitor(): {
  snapshot(): NetworkSnapshot;
  subscribe(cb: (s: NetworkSnapshot) => void): () => void;
  reset(): void;
} {
  throw new Error('not implemented');
}
