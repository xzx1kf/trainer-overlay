import { useEffect, useRef, useState } from 'react';
import { PowerTrace } from '../../../core';
import type { OverlayFrame, OverlayStatus } from '../../../preload/api';
import { WorkoutGraph } from '../graph/WorkoutGraph';
import { clock, describeErg } from '../rideFormat';
import './overlay.css';

/**
 * The always-on-top overlay window: the workout graph with live power, and a
 * one-line read-out (the full metrics panel comes in #15).
 */
export function Overlay() {
  const [frame, setFrame] = useState<OverlayFrame | null>(null);
  const [status, setStatus] = useState<OverlayStatus | null>(null);
  // Live power against workout position, recorded from incoming frames.
  const [trace] = useState(() => new PowerTrace());
  const [traceVersion, setTraceVersion] = useState(0);
  const rideId = useRef<number | null>(null);

  useEffect(
    () =>
      window.api.overlay.onFrame((next) => {
        const id = next.ride?.id ?? null;
        if (id !== rideId.current) {
          trace.clear(); // a new ride (or none): start a fresh trace
          rideId.current = id;
        }
        if (next.ride?.state === 'running' && next.data) {
          trace.add(next.ride.positionSec, next.data.powerW);
          setTraceVersion((v) => v + 1);
        }
        setFrame(next);
      }),
    [trace],
  );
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
      <Body frame={frame} trace={trace} traceVersion={traceVersion} />
    </div>
  );
}

function Body({
  frame,
  trace,
  traceVersion,
}: {
  frame: OverlayFrame | null;
  trace: PowerTrace;
  traceVersion: number;
}) {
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
    <div className="body with-graph">
      <WorkoutGraph
        className="graph"
        workout={ride.workout}
        ftp={ride.ftp}
        positionSec={ride.positionSec}
        trace={trace}
        traceVersion={traceVersion}
      />
      <div className="line readout">
        <span className="power">
          {power} <small>/ {target}</small>
        </span>
        <span>{clock(ride.lapRemainingSec)}</span>
        <span className={erg.off ? 'erg-off' : 'step'}>
          {erg.off ? erg.short : (ride.stepLabel ?? ride.state)}
        </span>
      </div>
    </div>
  );
}
