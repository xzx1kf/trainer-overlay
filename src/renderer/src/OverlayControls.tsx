import { useEffect, useState } from 'react';
import {
  OVERLAY_OPACITY_MAX,
  OVERLAY_OPACITY_MIN,
  OVERLAY_PANEL_SPECS,
  OVERLAY_PANELS,
  overlayLayouts,
  OVERLAY_THEME_SPECS,
  OVERLAY_THEMES,
  type OverlayLayout,
  type OverlayPanel,
  type OverlayTheme,
  type PowerAverageSec,
  type Settings,
} from '../../core';
import type { OverlayStatus } from '../../preload/api';

const LAYOUT_TITLES: Record<OverlayLayout, string> = {
  horizontal: 'Horizontal',
  vertical: 'Vertical',
};

/** Show/hide each overlay window, set its opacity and layout, and reset positions. */
export function OverlayControls({
  overlays,
  theme,
  powerAverageSec,
}: {
  overlays: Settings['overlays'];
  theme: OverlayTheme;
  powerAverageSec: PowerAverageSec;
}) {
  const [status, setStatus] = useState<OverlayStatus | null>(null);

  useEffect(() => {
    void window.api.overlay.getStatus().then(setStatus);
    return window.api.overlay.onStatus(setStatus);
  }, []);

  if (!status) return null;
  const shortcut = status.clickThroughShortcut?.replace('Control', 'Ctrl');

  const row = (panel: OverlayPanel) => {
    const { title } = OVERLAY_PANEL_SPECS[panel];
    const visible = status.visible[panel];
    const opacity = Math.round(overlays[panel].opacity * 100);
    const id = `overlay-opacity-${panel}`;
    return (
      <div className="row overlay-row" key={panel}>
        <strong className="overlay-name">{title}</strong>
        <button onClick={() => void window.api.overlay.setVisible(panel, !visible)}>
          {visible ? 'Hide' : 'Show'}
        </button>
        <label htmlFor={id}>Opacity</label>
        <input
          id={id}
          type="range"
          min={OVERLAY_OPACITY_MIN * 100}
          max={OVERLAY_OPACITY_MAX * 100}
          step={5}
          value={opacity}
          onChange={(e) =>
            void window.api.settings.update({
              overlays: { [panel]: { opacity: Number(e.target.value) / 100 } },
            })
          }
        />
        <span className="unit">{opacity} %</span>
        {overlayLayouts(panel).length > 1 && (
          <>
            <label htmlFor={`overlay-layout-${panel}`}>Layout</label>
            <select
              id={`overlay-layout-${panel}`}
              value={overlays[panel].layout}
              onChange={(e) =>
                void window.api.settings.update({
                  overlays: { [panel]: { layout: e.target.value as OverlayLayout } },
                })
              }
            >
              {overlayLayouts(panel).map((l) => (
                <option key={l} value={l}>
                  {LAYOUT_TITLES[l]}
                </option>
              ))}
            </select>
          </>
        )}
        <span className="muted">
          {overlays[panel].enabled ? 'shows when a ride starts' : 'off for rides'}
        </span>
      </div>
    );
  };

  return (
    <section className="overlay-controls">
      <h2>Overlays</h2>
      <div className="row">
        <label htmlFor="overlay-theme">Theme</label>
        <select
          id="overlay-theme"
          value={theme}
          onChange={(e) =>
            void window.api.settings.update({ overlayTheme: e.target.value as OverlayTheme })
          }
        >
          {OVERLAY_THEMES.map((t) => (
            <option key={t} value={t}>
              {OVERLAY_THEME_SPECS[t].title}
            </option>
          ))}
        </select>
        <span className="muted">{OVERLAY_THEME_SPECS[theme].description}</span>
      </div>
      {OVERLAY_PANELS.map(row)}
      <div className="row">
        <button
          onClick={() =>
            void window.api.settings.update({
              overlays: { graph: { bounds: null }, metrics: { bounds: null } },
            })
          }
        >
          Reset positions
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
        Click-through (both overlays): <strong>{status.clickThrough ? 'on' : 'off'}</strong>
        {shortcut
          ? ` · press ${shortcut} anywhere to toggle`
          : ' · shortcut unavailable (another app is using it)'}
      </p>
    </section>
  );
}
