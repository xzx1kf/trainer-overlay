import { useEffect, useState } from 'react';
import { HeartRateMonitor, type ConnectionState, type HeartRateReading } from '../../core';
import { WebBluetoothHeartRateTransport } from './ble/WebBluetoothHeartRateTransport';

export interface HeartRateStatus {
  monitor: HeartRateMonitor;
  state: ConnectionState;
  /** Latest reading while connected; `null` otherwise. */
  latest: HeartRateReading | null;
}

/**
 * One heart-rate strap for the app's lifetime. Disconnected before the window
 * closes, like the trainer.
 */
export function useHeartRate(): HeartRateStatus {
  const [monitor] = useState(() => new HeartRateMonitor(new WebBluetoothHeartRateTransport()));
  const [state, setState] = useState<ConnectionState>(monitor.state);
  const [latest, setLatest] = useState<HeartRateReading | null>(null);

  useEffect(() => {
    const offState = monitor.onStateChange((next) => {
      setState(next);
      if (next !== 'connected') setLatest(null);
    });
    const offReading = monitor.onReading(setLatest);
    // After the trainer is released (#43): disconnecting at the same time can
    // make the trainer's release write fail.
    const offClose = window.api.lifecycle.onBeforeClose(() => monitor.disconnect(), 'disconnect');
    return () => {
      offState();
      offReading();
      offClose();
    };
  }, [monitor]);

  return { monitor, state, latest };
}
