import { useEffect, useRef, useState } from 'react';
import type { BluetoothDeviceInfo } from '../../../preload/api';

/**
 * Lists devices found for the pending `requestDevice()` (sent by main as
 * Electron discovers them) and answers with the rider's choice.
 */
export function DevicePicker() {
  const [devices, setDevices] = useState<BluetoothDeviceInfo[] | null>(null);
  const [chosen, setChosen] = useState(false);
  // Cancel pressed before main offered any device: answer on the first list.
  const cancelWhenOffered = useRef(false);

  useEffect(
    () =>
      window.api.bluetooth.onDevices((list) => {
        if (cancelWhenOffered.current) {
          cancelWhenOffered.current = false;
          void window.api.bluetooth.chooseDevice('');
          return;
        }
        setDevices(list);
      }),
    [],
  );

  function choose(deviceId: string) {
    setChosen(true);
    void window.api.bluetooth.chooseDevice(deviceId).then((accepted) => {
      if (!accepted && deviceId === '') cancelWhenOffered.current = true;
    });
  }

  if (chosen) return <p className="muted">Connecting…</p>;

  return (
    <div className="picker" role="dialog" aria-label="Choose a trainer">
      <p>{devices?.length ? 'Choose your trainer:' : 'Searching for trainers…'}</p>
      <ul>
        {devices?.map((d) => (
          <li key={d.id}>
            <button onClick={() => choose(d.id)}>{d.name}</button>
          </li>
        ))}
      </ul>
      <button onClick={() => choose('')}>Cancel</button>
    </div>
  );
}
