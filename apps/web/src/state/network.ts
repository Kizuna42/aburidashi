import { createNetworkMonitor } from '../engine/network';
import { network } from './store';

/** Starts the Resource Timing monitor and mirrors it into the network signal. */
export function startNetworkMonitor(): () => void {
  try {
    const monitor = createNetworkMonitor();
    network.value = monitor.snapshot();
    return monitor.subscribe((s) => {
      network.value = s;
    });
  } catch {
    network.value = null;
    return () => {};
  }
}
