import { useEffect, useState } from 'react';
import type { AppInfo } from '../../preload/api';
import { FtpForm } from './FtpForm';
import { sampleWorkout } from './sampleWorkout';
import { TrainerPanel } from './TrainerPanel';
import { useSettings } from './useSettings';
import { WorkoutPreview } from './WorkoutPreview';

export function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const settings = useSettings();

  useEffect(() => {
    void window.api.getAppInfo().then(setInfo);
  }, []);

  return (
    <main>
      <h1>trainer-overlay</h1>
      {settings && (
        <>
          <FtpForm ftp={settings.ftp} />
          <TrainerPanel useSimulatedTrainer={settings.useSimulatedTrainer} ftp={settings.ftp} />
          <WorkoutPreview workout={sampleWorkout} ftp={settings.ftp} />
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
