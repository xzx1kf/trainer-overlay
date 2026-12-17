import { useEffect, useMemo, useState } from 'react';
import {
  FecTrainer,
  mergeLiveData,
  SimulatedTrainer,
  type ConnectionState,
  type HeartRateErgSettings,
  type HeartRateReading,
  type LiveData,
  type Trainer,
  type Workout,
} from '../../core';
import { WebBluetoothFecTransport } from './ble/WebBluetoothFecTransport';
import { buildOverlayFrame } from './overlayFrame';
import { useRide, type RideControls } from './useRide';
import { useTrainer } from './useTrainer';

export const DEFAULT_SIM_CADENCE = 90;

export interface TrainerSession {
  trainer: Trainer;
  state: ConnectionState;
  /** Trainer data with the strap's HR merged in: what the app and overlay show. */
  latest: LiveData | null;
  ride: RideControls;
  /** A ride is running or paused. */
  riding: boolean;
  /** True while the first connect is choosing a device (not during a reconnect). */
  picking: boolean;
  error: string | null;
  connect(): void;
  disconnect(): void;
  startRide(workout: Workout): void;
  /** Run a trainer action, showing its error (if any) in `error`. */
  run(action: () => Promise<void>): void;
}

/**
 * The trainer, its live data and the ride. Lives in the main window's page,
 * which owns the Bluetooth connection.
 */
export function useTrainerSession({
  useSimulatedTrainer,
  ftp,
  heartRateErg,
  heartRate,
}: {
  useSimulatedTrainer: boolean;
  ftp: number;
  /** LTHR and power range for heart-rate steps. */
  heartRateErg: HeartRateErgSettings;
  /** Latest reading from the heart-rate strap, if one is connected. */
  heartRate: HeartRateReading | null;
}): TrainerSession {
  // A fresh trainer each time the setting changes; useTrainer disconnects the old one.
  const trainer = useMemo<Trainer>(
    () =>
      useSimulatedTrainer
        ? new SimulatedTrainer({ cadenceRpm: DEFAULT_SIM_CADENCE })
        : new FecTrainer(new WebBluetoothFecTransport()),
    [useSimulatedTrainer],
  );
  const { state, latest: trainerLatest } = useTrainer(trainer);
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
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  // Keep the overlay windows up to date.
  useEffect(() => {
    window.api.overlay.publish(buildOverlayFrame(trainer, state, latest, ftp, ride.view));
  }, [trainer, state, latest, ftp, ride.view]);

  // Take the trainer out of ERG and disconnect before the window closes.
  useEffect(() => window.api.lifecycle.onBeforeClose(() => trainer.disconnect()), [trainer]);

  function run(action: () => Promise<void>) {
    setError(null);
    action().catch((e: unknown) => {
      // Web Bluetooth reports a cancelled picker as NotFoundError: not an error to show.
      if (e instanceof DOMException && e.name === 'NotFoundError') return;
      setError(e instanceof Error ? e.message : String(e));
    });
  }

  return {
    trainer,
    state,
    latest,
    ride,
    riding,
    picking,
    error,
    connect() {
      setPicking(trainer instanceof FecTrainer);
      setError(null);
      trainer
        .connect()
        .catch((e: unknown) => {
          if (e instanceof DOMException && e.name === 'NotFoundError') return;
          setError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => setPicking(false));
    },
    disconnect() {
      run(() => trainer.disconnect());
    },
    startRide(workout) {
      ride.start(workout);
      // The point of riding: the overlays come up over the video.
      void window.api.overlay.showForRide();
    },
    run,
  };
}
