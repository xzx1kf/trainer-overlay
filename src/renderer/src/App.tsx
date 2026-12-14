import { useEffect, useState } from 'react';
import type { AppInfo } from '../../preload/api';
import { FtpForm, WeightForm } from './FtpForm';
import { HeartRatePanel } from './HeartRatePanel';
import { IntervalsPanel } from './IntervalsPanel';
import { OverlayControls } from './OverlayControls';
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
      <h1>trainer-overlay</h1>
      {settings && (
        <>
          <FtpForm ftp={settings.ftp} />
          <WeightForm weightKg={settings.riderWeightKg} />
          <OverlayControls
            overlays={settings.overlays}
            theme={settings.overlayTheme}
            powerAverageSec={settings.powerAverageSec}
          />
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
          <IntervalsPanel autoUpload={settings.intervalsAutoUpload} />
          <HeartRatePanel heartRate={heartRate} settings={settings} />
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
