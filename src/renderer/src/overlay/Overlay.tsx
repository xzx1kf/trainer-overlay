import { useEffect, useState } from 'react';
import type { OverlayFrame, OverlayStatus } from '../../../preload/api';
import { clock, describeErg } from '../rideFormat';
import './overlay.css';

/**
 * The always-on-top overlay window. A simple read-out for now: the graph
 * (#14) and the full metrics panel (#15) replace the body.
 */
export function Overlay() {
  const [frame, setFrame] = useState<OverlayFrame | null>(null);
  const [status, setStatus] = useState<OverlayStatus | null>(null);

  useEffect(() => window.api.overlay.onFrame(setFrame), []);
  useEffect(() => {
    void window.api.overlay.getStatus().then(setStatus);
    return window.api.overlay.onStatus(setStatus);
  }, []);

  const clickThrough = status?.clickThrough ?? false;

  return (
    <div className={clickThrough ? 'overlay click-through' : 'overlay'}>
      {!clickThrough && (
        <header className="handle" title="Drag to move">
          <span>⠿ trainer-overlay</span>
          <span className="hint">
            {status?.clickThroughShortcut &&
              `${status.clickThroughShortcut.replace(/Control/, 'Ctrl')}: click-through`}
          </span>
          <button
            className="close"
            title="Hide overlay"
            onClick={() => void window.api.overlay.setVisible(false)}
          >
            ✕
          </button>
        </header>
      )}
      <Body frame={frame} />
    </div>
  );
}

function Body({ frame }: { frame: OverlayFrame | null }) {
  if (!frame) return <p className="waiting">Waiting for the main window…</p>;

  const power = frame.data ? `${frame.data.powerW}` : '--';
  const ride = frame.ride;
  if (!ride) {
    return (
      <div className="body">
        <div className="big">
          {power}
          <small> W</small>
        </div>
        <div className="line">
          {frame.trainer.name}: {frame.trainer.state}
        </div>
      </div>
    );
  }

  const erg = describeErg(ride.mode);
  const target =
    ride.mode.kind === 'erg' || (ride.mode.kind === 'paused' && ride.mode.watts !== null)
      ? `${ride.mode.watts} W`
      : '--';

  return (
    <div className="body">
      <div className="big">
        {power}
        <small> W</small>
        <span className="target"> / {target}</span>
      </div>
      <div className="line">
        <span>{clock(ride.lapRemainingSec)} left</span>
        <span className="step">{ride.stepLabel ?? ride.state}</span>
      </div>
      <div className={erg.off ? 'line erg-off' : 'line'}>{erg.text}</div>
    </div>
  );
}
