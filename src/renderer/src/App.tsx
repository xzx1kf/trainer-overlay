import { useEffect, useState } from 'react';
import type { AppInfo } from '../../preload/api';

export function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    void window.api.getAppInfo().then(setInfo);
  }, []);

  return (
    <main>
      <h1>trainer-overlay</h1>
      <p>Placeholder. The overlay and settings UI land in later issues.</p>
      {info && (
        <p className="muted">
          v{info.version} · Electron {info.electron} · Chrome {info.chrome} · Node {info.node}
        </p>
      )}
    </main>
  );
}
