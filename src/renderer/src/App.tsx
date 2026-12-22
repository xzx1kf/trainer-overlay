import { useEffect, useRef, useState } from 'react';
import type { Settings } from '../../core';
import type { OverlayStatus, RideStatus } from '../../preload/api';
import { RidePanel } from './RidePanel';
import { StartBar } from './StartBar';
import { StatusBar } from './StatusBar';
import { TrainerTools } from './TrainerTools';
import { useHeartRate, type HeartRateStatus } from './useHeartRate';
import { useSettings } from './useSettings';
import { useTrainerSession } from './useTrainerSession';
import { WorkoutPanel, type LoadedWorkout } from './WorkoutPanel';

/** The main window: the ride home. Settings live in their own window (#62). */
export function App() {
  const settings = useSettings();
  const heartRate = useHeartRate();

  return (
    <main className="ride-home">
      {settings && <RideHome settings={settings} heartRate={heartRate} />}
    </main>
  );
}

function RideHome({ settings, heartRate }: { settings: Settings; heartRate: HeartRateStatus }) {
  const [loaded, setLoaded] = useState<LoadedWorkout | null>(null);
  const [hrPicking, setHrPicking] = useState(false);
  const [overlayStatus, setOverlayStatus] = useState<OverlayStatus | null>(null);
  const session = useTrainerSession({
    useSimulatedTrainer: settings.useSimulatedTrainer,
    ftp: settings.ftp,
    heartRate: heartRate.latest,
    heartRateErg: {
      lthr: settings.lthr,
      minFtpFraction: settings.hrErgMinFtp,
      maxFtpFraction: settings.hrErgMaxFtp,
    },
  });

  useEffect(() => {
    void window.api.overlay.getStatus().then(setOverlayStatus);
    return window.api.overlay.onStatus(setOverlayStatus);
  }, []);

  // Main minimises this window when a ride starts and builds the tray menu from this.
  const playerState = session.ride.view?.snapshot.state ?? 'idle';
  const rideStatus: RideStatus = playerState === 'idle' ? 'none' : playerState;
  useEffect(() => window.api.ride.publishStatus(rideStatus), [rideStatus]);

  // "End ride" in the tray menu: the same as the End ride button.
  const stopRide = useRef(session.ride.stop);
  useEffect(() => {
    stopRide.current = session.ride.stop;
  });
  useEffect(() => window.api.ride.onEnd(() => stopRide.current()), []);

  return (
    <>
      <StatusBar
        session={session}
        heartRate={heartRate}
        hrPicking={hrPicking}
        onHrPicking={setHrPicking}
      >
        <button className="settings-button" onClick={() => void window.api.windows.openSettings()}>
          Settings
        </button>
      </StatusBar>

      {/* During a ride (and until it's closed) the ride replaces the workout picker. */}
      {session.ride.view ? (
        // Stays mounted through a trainer dropout so the ride carries on.
        <RidePanel
          key={session.ride.view.id}
          ride={session.ride}
          view={session.ride.view}
          live={session.latest}
          ftp={settings.ftp}
          shortcuts={overlayStatus?.rideShortcuts ?? null}
        />
      ) : (
        <WorkoutPanel loaded={loaded} onLoaded={setLoaded} ftp={settings.ftp}>
          <StartBar
            session={session}
            workout={loaded?.workout ?? null}
            heartRateConnected={heartRate.state === 'connected'}
            pickerBusy={hrPicking}
            minimizes={settings.minimizeOnRideStart}
          />
        </WorkoutPanel>
      )}

      <TrainerTools session={session} />
    </>
  );
}
