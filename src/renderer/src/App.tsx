import { useEffect, useState } from 'react';
import type { AppInfo } from '../../preload/api';
import { HeartRatePanel } from './HeartRatePanel';
import { TrainerPanel } from './TrainerPanel';
import { useHeartRate } from './useHeartRate';
import { useSettings } from './useSettings';
import { WorkoutPanel, type LoadedWorkout } from './WorkoutPanel';

export function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const settings = useSettings();
  const [loaded, setLoaded] = useState<LoadedWorkout | null>(null);
  const heartRate = useHeartRate();

  useEffect(() => {
    void window.api.getAppInfo().then(setInfo);
  }, []);

  return (
    <main>
      <header className="app-header">
        <h1>trainer-overlay</h1>
        {settings && <span className="muted">FTP {settings.ftp} W</span>}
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
      </header>
      {settings && (
        <>
          <WorkoutPanel loaded={loaded} onLoaded={setLoaded} ftp={settings.ftp} />
          <TrainerPanel
            useSimulatedTrainer={settings.useSimulatedTrainer}
            ftp={settings.ftp}
            workout={loaded?.workout ?? null}
            heartRate={heartRate.latest}
            heartRateErg={{
              lthr: settings.lthr,
              minFtpFraction: settings.hrErgMinFtp,
              maxFtpFraction: settings.hrErgMaxFtp,
            }}
          />
          <HeartRatePanel heartRate={heartRate} />
        </>
      )}
      {info && (
        <p className="muted">
          v{info.version} · Electron {info.electron} · Chrome {info.chrome} · Node {info.node}
        </p>
      )}
    </main>
  );
}
