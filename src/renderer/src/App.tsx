import { useEffect, useRef, useState } from 'react';
import type { Settings } from '../../core';
import type { AppInfo, OverlayStatus, RideStatus } from '../../preload/api';
import { RidePanel } from './RidePanel';
import { StatusBar } from './StatusBar';
import { TrainerTools } from './TrainerTools';
import { useHeartRate, type HeartRateStatus } from './useHeartRate';
import { useSettings } from './useSettings';
import { useTrainerSession } from './useTrainerSession';
import { WorkoutPanel, type LoadedWorkout } from './WorkoutPanel';

/** The main window: the ride home. Settings live in their own window (#62). */
export function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const settings = useSettings();
  const heartRate = useHeartRate();

  useEffect(() => {
    void window.api.getAppInfo().then(setInfo);
  }, []);

  return (
    <main className="ride-home">
      {settings && <RideHome settings={settings} heartRate={heartRate} />}
      {info && (
        <p className="muted app-info">
          v{info.version} · Electron {info.electron} · Chrome {info.chrome} · Node {info.node}
        </p>
      )}
    </main>
  );
}

function RideHome({ settings, heartRate }: { settings: Settings; heartRate: HeartRateStatus }) {
  const [loaded, setLoaded] = useState<LoadedWorkout | null>(null);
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

  const ridePanel = (
    // Stays mounted through a trainer dropout so the ride carries on.
    <RidePanel
      ride={session.ride}
      workout={loaded?.workout ?? null}
      connected={session.state === 'connected'}
      heartRateConnected={heartRate.state === 'connected'}
      onStart={session.startRide}
      shortcuts={overlayStatus?.rideShortcuts ?? null}
    />
  );

  return (
    <>
      <StatusBar session={session} heartRate={heartRate}>
        <span className="muted">FTP {settings.ftp} W</span>
        <button
          className="settings-button"
          aria-label="Settings"
          title="Settings"
          onClick={() => void window.api.windows.openSettings()}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
      </StatusBar>

      {/* During a ride (and until it's closed) the ride replaces the workout picker. */}
      {session.ride.view ? (
        <section className="ride-view">{ridePanel}</section>
      ) : (
        <WorkoutPanel loaded={loaded} onLoaded={setLoaded} ftp={settings.ftp}>
          {ridePanel}
        </WorkoutPanel>
      )}

      <TrainerTools session={session} />
    </>
  );
}
