import { render } from 'preact';
import { startNetworkMonitor } from './state/network';
import { loadEngine } from './state/scan';
import { App } from './ui/App';
import './ui/styles.css';

startNetworkMonitor();

if (import.meta.env.DEV) {
  const mock = new URLSearchParams(location.search).get('mock');
  if (mock === 'pdf' || mock === 'text') {
    void import('./ui/dev/mock').then((m) => m.loadMock(mock));
  }
}

const root = document.getElementById('app');
if (root) render(<App />, root);

// Warm the engine once the page is idle so the first scan starts without a download pause.
const warm = () => void loadEngine().catch(() => {});
if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 4000 });
else setTimeout(warm, 1500);
