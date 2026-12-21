import { useEffect, useState } from 'react';
import {
  DEFAULT_OVERLAY_THEME,
  OVERLAY_PANEL_SPECS,
  type OverlayPanel,
  type OverlayTheme,
} from '../../../core';
import type { OverlayFrame, OverlayStatus } from '../../../preload/api';
import { GraphOverlay } from './GraphOverlay';
import { MetricsOverlay } from './MetricsOverlay';
import { RideControlBar } from './RideControlBar';
import './overlay.css';

/**
 * One always-on-top overlay window: the workout graph or the metrics (#36).
 * Both share the top bar (drag handle, ride controls, hide) and the live
 * data relayed from the main window.
 */
export function Overlay({ panel }: { panel: OverlayPanel }) {
  const [frame, setFrame] = useState<OverlayFrame | null>(null);
  const [status, setStatus] = useState<OverlayStatus | null>(null);
  const [theme, setTheme] = useState<OverlayTheme>(DEFAULT_OVERLAY_THEME);
  // Pointer over the window. Mouse moves still arrive in click-through mode.
  const [hovered, setHovered] = useState(false);

  // The theme (#46): overlay.css styles html.overlay-view[data-theme=…].
  useEffect(() => {
    void window.api.settings.get().then((s) => setTheme(s.overlayTheme));
    return window.api.settings.onChanged((s) => setTheme(s.overlayTheme));
  }, []);
  useEffect(() => {
    document.documentElement.dataset['theme'] = theme;
  }, [theme]);

  useEffect(() => window.api.overlay.onFrame(setFrame), []);
  // Each window gets its own title, so Windows (and tools) can tell them apart.
  useEffect(() => {
    document.title = `trainer-overlay: ${OVERLAY_PANEL_SPECS[panel].title}`;
  }, [panel]);
  useEffect(() => {
    void window.api.overlay.getStatus().then(setStatus);
    return window.api.overlay.onStatus(setStatus);
  }, []);

  const clickThrough = status?.clickThrough ?? false;
  const rideState = frame?.ride?.state;
  const riding = rideState === 'running' || rideState === 'paused';
  const { title } = OVERLAY_PANEL_SPECS[panel];
  // The metrics overlay has its own control bar (#65); the graph keeps them in its top bar.
  const barControls = panel === 'metrics';

  return (
    <div
      className={`overlay overlay-${panel}${clickThrough ? ' click-through' : ''}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {!clickThrough && (
        <header className="handle" title="Drag to move">
          <span>⠿ {title}</span>
          <span className="hint">
            {status?.clickThroughShortcut &&
              `${status.clickThroughShortcut.replace(/Control/, 'Ctrl')}: click-through`}
          </span>
          {riding && !barControls && (
            <span className="controls">
              <button title="Previous step" onClick={() => window.api.ride.sendCommand('skipBack')}>
                ⏮
              </button>
              <button
                title={rideState === 'paused' ? 'Resume' : 'Pause'}
                onClick={() => window.api.ride.sendCommand('togglePause')}
              >
                {rideState === 'paused' ? '▶' : '⏸'}
              </button>
              <button title="Next step" onClick={() => window.api.ride.sendCommand('skipForward')}>
                ⏭
              </button>
            </span>
          )}
          <button
            className="close"
            title={`Hide the ${title.toLowerCase()} overlay`}
            onClick={() => void window.api.overlay.setVisible(panel, false)}
          >
            ✕
          </button>
        </header>
      )}
      {frame ? (
        panel === 'graph' ? (
          <GraphOverlay frame={frame} theme={theme} />
        ) : (
          <MetricsOverlay frame={frame} />
        )
      ) : (
        <p className="waiting">Waiting for the main window…</p>
      )}
      {barControls && riding && hovered && rideState && (
        <RideControlBar rideState={rideState} intensity={frame?.ride?.intensity ?? 1} />
      )}
    </div>
  );
}
