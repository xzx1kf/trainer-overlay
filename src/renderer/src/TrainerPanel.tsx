import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  FecTrainer,
  mergeLiveData,
  SimulatedTrainer,
  type HeartRateErgSettings,
  type HeartRateReading,
  type Trainer,
  type Workout,
} from '../../core';
import type { OverlayStatus } from '../../preload/api';
import { DevicePicker } from './ble/DevicePicker';
import { WebBluetoothFecTransport } from './ble/WebBluetoothFecTransport';
import { buildOverlayFrame } from './overlayFrame';
import { RidePanel } from './RidePanel';
import { useRide } from './useRide';
import { useTrainer } from './useTrainer';

const DEFAULT_SIM_CADENCE = 90;

export function TrainerPanel({
  useSimulatedTrainer,
  ftp,
  workout,
  heartRate,
  heartRateErg,
}: {
  useSimulatedTrainer: boolean;
  ftp: number;
  /** LTHR and power range for heart-rate steps. */
  heartRateErg: HeartRateErgSettings;
  /** The open workout, ridden when Start is pressed. */
  workout: Workout | null;
  /** Latest reading from the heart-rate strap, if one is connected. */
  heartRate: HeartRateReading | null;
}) {
  // A fresh trainer each time the toggle changes; useTrainer disconnects the old one.
  const trainer = useMemo<Trainer>(
    () =>
      useSimulatedTrainer
        ? new SimulatedTrainer({ cadenceRpm: DEFAULT_SIM_CADENCE })
        : new FecTrainer(new WebBluetoothFecTransport()),
    [useSimulatedTrainer],
  );
  const { state, latest: trainerLatest } = useTrainer(trainer);
  // Trainer data with the strap's HR merged in: what the panel and overlay show.
  // "Now" is the newest sample time (render must stay pure): while the trainer
  // streams, a strap reading that stopped updating ages out; when the strap
  // drops, useHeartRate clears its reading.
  const latest = mergeLiveData(
    state === 'connected' ? trainerLatest : null,
    heartRate,
    Math.max(trainerLatest?.timestamp ?? 0, heartRate?.timestamp ?? 0),
  );
  const ride = useRide(trainer, ftp, heartRateErg, latest);
  const riding = ride.view?.snapshot.state === 'running' || ride.view?.snapshot.state === 'paused';
  const [overlayStatus, setOverlayStatus] = useState<OverlayStatus | null>(null);

  useEffect(() => {
    void window.api.overlay.getStatus().then(setOverlayStatus);
    return window.api.overlay.onStatus(setOverlayStatus);
  }, []);

  function startRide(toRide: Workout) {
    ride.start(toRide);
    // The point of riding: the overlays come up over the video.
    void window.api.overlay.showForRide();
  }
  const [target, setTarget] = useState('200');
  const [error, setError] = useState<string | null>(null);
  // True while the first connect is choosing a device (not during a reconnect).
  const [picking, setPicking] = useState(false);

  // Keep the overlay windows up to date.
  useEffect(() => {
    window.api.overlay.publish(buildOverlayFrame(trainer, state, latest, ftp, ride.view));
  }, [trainer, state, latest, ftp, ride.view]);

  // Take the trainer out of ERG and disconnect before the window closes.
  useEffect(() => window.api.lifecycle.onBeforeClose(() => trainer.disconnect()), [trainer]);

  async function run(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (e) {
      // Web Bluetooth reports a cancelled picker as NotFoundError: not an error to show.
      if (e instanceof DOMException && e.name === 'NotFoundError') return;
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function submitTarget(event: FormEvent) {
    event.preventDefault();
    void run(() => trainer.setTargetPower(Number(target)));
  }

  function connect() {
    const real = trainer instanceof FecTrainer;
    setPicking(real);
    void run(() => trainer.connect()).finally(() => setPicking(false));
  }

  return (
    <section className="trainer">
      <h2>Trainer</h2>
      <label className="toggle">
        <input
          type="checkbox"
          checked={useSimulatedTrainer}
          onChange={(e) =>
            void window.api.settings.update({ useSimulatedTrainer: e.target.checked })
          }
        />
        Use simulated trainer <span className="muted">(dev)</span>
      </label>

      <p>
        {trainer.name}: <strong>{state}</strong>{' '}
        {state === 'disconnected' ? (
          <button onClick={connect}>
            {trainer instanceof FecTrainer ? 'Connect trainer' : 'Connect'}
          </button>
        ) : (
          // While picking, the picker's Cancel is the way out.
          !picking && (
            <button onClick={() => void run(() => trainer.disconnect())}>Disconnect</button>
          )
        )}
      </p>
      {picking && <DevicePicker />}

      {state === 'connected' && (
        <>
          <dl className="metrics">
            <div>
              <dt>Power</dt>
              <dd>{latest?.powerW !== undefined ? `${latest.powerW} W` : '–'}</dd>
            </div>
            <div>
              <dt>Cadence</dt>
              <dd>{latest?.cadenceRpm !== undefined ? `${latest.cadenceRpm} rpm` : '–'}</dd>
            </div>
            <div>
              <dt>Heart rate</dt>
              <dd>{latest?.heartRateBpm !== undefined ? `${latest.heartRateBpm} bpm` : '–'}</dd>
            </div>
          </dl>

          {/* Manual ERG is for testing; during a ride the workout drives the trainer. */}
          {!riding && (
            <form className="row" onSubmit={submitTarget}>
              <label htmlFor="target">ERG target</label>
              <input
                id="target"
                type="number"
                required
                min={0}
                step={1}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
              <span className="unit">W</span>
              <button type="submit">Set</button>
              <button type="button" onClick={() => void run(() => trainer.setTargetPower(null))}>
                Release ERG
              </button>
            </form>
          )}

          {trainer instanceof SimulatedTrainer && <SimulatorControls trainer={trainer} />}
        </>
      )}
      {error && <p className="error">{error}</p>}

      <h3>Ride</h3>
      {/* Stays mounted through a dropout so the ride carries on. */}
      <RidePanel
        ride={ride}
        workout={workout}
        connected={state === 'connected'}
        onStart={startRide}
        shortcuts={overlayStatus?.rideShortcuts ?? null}
      />
    </section>
  );
}

function SimulatorControls({ trainer }: { trainer: SimulatedTrainer }) {
  const [cadence, setCadence] = useState(String(DEFAULT_SIM_CADENCE));
  const [heartRate, setHeartRate] = useState('');
  // A simulated heart that follows the power, for trying heart-rate ERG without a strap.
  const [followPower, setFollowPower] = useState(false);

  // Empty input = sensor absent.
  const parse = (value: string) => (value.trim() === '' ? null : Math.max(0, Number(value)));

  return (
    <div className="row">
      <span className="muted">Simulate:</span>
      <label htmlFor="sim-cadence">cadence</label>
      <input
        id="sim-cadence"
        type="number"
        min={0}
        value={cadence}
        onChange={(e) => {
          setCadence(e.target.value);
          trainer.setCadence(parse(e.target.value));
        }}
      />
      <label htmlFor="sim-hr">HR</label>
      <input
        id="sim-hr"
        type="number"
        min={0}
        placeholder="none"
        value={heartRate}
        disabled={followPower}
        onChange={(e) => {
          setHeartRate(e.target.value);
          trainer.setHeartRate(parse(e.target.value));
        }}
      />
      <label className="toggle">
        <input
          type="checkbox"
          checked={followPower}
          onChange={(e) => {
            setFollowPower(e.target.checked);
            trainer.setHeartRate(e.target.checked ? 'simulated' : parse(heartRate));
          }}
        />
        HR follows power
      </label>
    </div>
  );
}
