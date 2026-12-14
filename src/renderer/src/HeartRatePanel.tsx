import { useState } from 'react';
import type { Settings } from '../../core';
import { DevicePicker } from './ble/DevicePicker';
import { HeartRateErgForm } from './HeartRateErgForm';
import { HeartRateRangeForm } from './HeartRateRangeForm';
import type { HeartRateStatus } from './useHeartRate';

/** Connect a heart-rate strap (separate from the trainer: the Neo 2 has no HR). */
export function HeartRatePanel({
  heartRate,
  settings,
}: {
  heartRate: HeartRateStatus;
  settings: Settings;
}) {
  const { monitor, state, latest } = heartRate;
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (e) {
      // A cancelled picker is NotFoundError: not an error to show.
      if (e instanceof DOMException && e.name === 'NotFoundError') return;
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function connect() {
    setPicking(true);
    void run(() => monitor.connect()).finally(() => setPicking(false));
  }

  const bpm =
    state !== 'connected'
      ? null
      : latest?.bpm === null
        ? 'no contact'
        : latest
          ? `${latest.bpm} bpm`
          : '–';

  return (
    <section className="heart-rate">
      <h2>Heart rate</h2>
      <p>
        {monitor.name}:{' '}
        <strong>{state === 'connecting' && !picking ? 'reconnecting' : state}</strong>{' '}
        {state === 'disconnected' ? (
          <button onClick={connect}>Connect HR strap</button>
        ) : (
          !picking && (
            <button onClick={() => void run(() => monitor.disconnect())}>Disconnect</button>
          )
        )}
        {bpm && <span className="hr-value"> · {bpm}</span>}
      </p>
      {picking && <DevicePicker />}
      {error && <p className="error">{error}</p>}
      <HeartRateRangeForm
        restingHr={settings.restingHr}
        lthr={settings.lthr}
        maxHr={settings.maxHr}
      />
      <HeartRateErgForm minFtp={settings.hrErgMinFtp} maxFtp={settings.hrErgMaxFtp} />
    </section>
  );
}
