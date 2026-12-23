import { useEffect, useState } from 'react';
import type { Settings } from '../../core';
import type { AppInfo } from '../../preload/api';
import { FtpForm, WeightForm } from './FtpForm';
import { HeartRateErgForm } from './HeartRateErgForm';
import { HeartRateRangeForm } from './HeartRateRangeForm';
import { IntervalsPanel } from './IntervalsPanel';
import { OverlayControls } from './OverlayControls';
import { useSettings } from './useSettings';

const SECTIONS = ['rider', 'devices', 'overlays', 'intervals', 'rides'] as const;
type Section = (typeof SECTIONS)[number];

const SECTION_TITLES: Record<Section, string> = {
  rider: 'Rider',
  devices: 'Devices',
  overlays: 'Overlays',
  intervals: 'intervals.icu',
  rides: 'Rides',
};

/** The Settings window: things set once, apart from the ride. */
export function SettingsApp() {
  const settings = useSettings();
  const [section, setSection] = useState<Section>('rider');
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    document.title = 'Settings';
    void window.api.getAppInfo().then(setInfo);
  }, []);

  return (
    <div className="settings-window">
      <nav className="settings-nav" aria-label="Settings sections">
        {SECTIONS.map((s) => (
          <button
            key={s}
            className={s === section ? 'selected' : undefined}
            aria-current={s === section ? 'page' : undefined}
            onClick={() => setSection(s)}
          >
            {SECTION_TITLES[s]}
          </button>
        ))}
        {info && (
          <p
            className="muted app-info"
            title={`Electron ${info.electron}, Chrome ${info.chrome}, Node ${info.node}`}
          >
            Version {info.version}
          </p>
        )}
      </nav>
      <main className="settings-content">
        {settings && <SectionContent section={section} settings={settings} />}
      </main>
    </div>
  );
}

function SectionContent({ section, settings }: { section: Section; settings: Settings }) {
  switch (section) {
    case 'rider':
      return (
        <>
          <h1>Rider</h1>
          <FtpForm ftp={settings.ftp} />
          <WeightForm weightKg={settings.riderWeightKg} />
          <h2>Heart rate</h2>
          <HeartRateRangeForm
            restingHr={settings.restingHr}
            lthr={settings.lthr}
            maxHr={settings.maxHr}
          />
          <HeartRateErgForm minFtp={settings.hrErgMinFtp} maxFtp={settings.hrErgMaxFtp} />
        </>
      );
    case 'devices':
      return (
        <>
          <h1>Devices</h1>
          <p className="muted">
            Connect the trainer and the heart-rate strap from the main window.
          </p>
          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.useSimulatedTrainer}
              onChange={(e) =>
                void window.api.settings.update({ useSimulatedTrainer: e.target.checked })
              }
            />
            Use simulated trainer <span className="muted">(dev)</span>
          </label>
        </>
      );
    case 'overlays':
      return (
        <OverlayControls
          overlays={settings.overlays}
          theme={settings.overlayTheme}
          powerAverageSec={settings.powerAverageSec}
        />
      );
    case 'intervals':
      return <IntervalsPanel autoUpload={settings.intervalsAutoUpload} />;
    case 'rides':
      return <RidesSection minimizeOnRideStart={settings.minimizeOnRideStart} />;
  }
}

function RidesSection({ minimizeOnRideStart }: { minimizeOnRideStart: boolean }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <h1>Rides</h1>
      <label className="toggle">
        <input
          type="checkbox"
          checked={minimizeOnRideStart}
          onChange={(e) =>
            void window.api.settings.update({ minimizeOnRideStart: e.target.checked })
          }
        />
        Minimise the main window when a ride starts
      </label>
      <p className="muted">
        It comes back when the ride ends. During the ride, the tray icon's menu can pause, end the
        ride or hide the overlays.
      </p>
      <p className="muted">
        Each ride is saved as a .fit file. To export a copy, use Export after the ride in the main
        window.
      </p>
      <p>
        <button
          onClick={() => {
            setError(null);
            window.api.rides.openFolder().catch((e: unknown) => {
              setError(e instanceof Error ? e.message : String(e));
            });
          }}
        >
          Open rides folder
        </button>
      </p>
      {error && <p className="error">{error}</p>}
    </>
  );
}
