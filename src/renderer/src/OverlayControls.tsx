import { useEffect, useState } from 'react';
import { OVERLAY_OPACITY_MAX, OVERLAY_OPACITY_MIN, type PowerAverageSec } from '../../core';
import type { OverlayStatus } from '../../preload/api';

/** Show/hide the overlay window and set its opacity. */
export function OverlayControls({
  opacity,
  powerAverageSec,
}: {
  opacity: number;
  powerAverageSec: PowerAverageSec;
}) {
  const [status, setStatus] = useState<OverlayStatus | null>(null);

  useEffect(() => {
    void window.api.overlay.getStatus().then(setStatus);
    return window.api.overlay.onStatus(setStatus);
  }, []);

  if (!status) return null;
  const shortcut = status.clickThroughShortcut?.replace('Control', 'Ctrl');

  return (
    <section className="overlay-controls">
      <h2>Overlay</h2>
      <div className="row">
        <button onClick={() => void window.api.overlay.setVisible(!status.visible)}>
          {status.visible ? 'Hide overlay' : 'Show overlay'}
        </button>
        <label htmlFor="overlay-opacity">Opacity</label>
        <input
          id="overlay-opacity"
          type="range"
          min={OVERLAY_OPACITY_MIN * 100}
          max={OVERLAY_OPACITY_MAX * 100}
          step={5}
          value={Math.round(opacity * 100)}
          onChange={(e) =>
            void window.api.settings.update({ overlayOpacity: Number(e.target.value) / 100 })
          }
        />
        <span className="unit">{Math.round(opacity * 100)} %</span>
        <button onClick={() => void window.api.settings.update({ overlayBounds: null })}>
          Reset position
        </button>
      </div>
      <label className="toggle">
        <input
          type="checkbox"
          checked={powerAverageSec > 0}
          onChange={(e) =>
            void window.api.settings.update({ powerAverageSec: e.target.checked ? 3 : 0 })
          }
        />
        Show 3 s average power
      </label>
      <p className="muted">
        Click-through: <strong>{status.clickThrough ? 'on' : 'off'}</strong>
        {shortcut
          ? ` · press ${shortcut} anywhere to toggle`
          : ' · shortcut unavailable (another app is using it)'}
      </p>
    </section>
  );
}
