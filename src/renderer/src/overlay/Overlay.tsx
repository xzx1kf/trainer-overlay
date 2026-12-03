import { useEffect, useRef, useState } from 'react';
import { PowerTrace, RollingAverage, type PowerAverageSec } from '../../../core';
import type { OverlayFrame, OverlayStatus } from '../../../preload/api';
import { WorkoutGraph } from '../graph/WorkoutGraph';
import { describeErg } from '../rideFormat';
import { MetricsPanel } from './MetricsPanel';
import './overlay.css';

interface Power {
  instant: number | undefined;
  /** 3 s rolling average. */
  average: number | undefined;
}

/**
 * The always-on-top overlay window: the workout graph with live power above
 * the metrics panel. Without a ride, just the metrics.
 */
export function Overlay() {
  const [frame, setFrame] = useState<OverlayFrame | null>(null);
  const [status, setStatus] = useState<OverlayStatus | null>(null);
  // Live power against workout position, recorded from incoming frames.
  const [trace] = useState(() => new PowerTrace());
  const [traceVersion, setTraceVersion] = useState(0);
  const rideId = useRef<number | null>(null);
  const [averager] = useState(() => new RollingAverage(3000));
  const [power, setPower] = useState<Power>({ instant: undefined, average: undefined });
  const [averageSec, setAverageSec] = useState<PowerAverageSec>(3);

  useEffect(() => {
    void window.api.settings.get().then((s) => setAverageSec(s.powerAverageSec));
    return window.api.settings.onChanged((s) => setAverageSec(s.powerAverageSec));
  }, []);

  useEffect(
    () =>
      window.api.overlay.onFrame((next) => {
        const { powerW, powerTimestamp } = next.data ?? {};
        if (powerW !== undefined && powerTimestamp !== undefined) {
          averager.add(powerTimestamp, powerW);
          setPower({ instant: powerW, average: averager.value() });
        } else {
          averager.clear();
          setPower({ instant: undefined, average: undefined });
        }
        const id = next.ride?.id ?? null;
        if (id !== rideId.current) {
          trace.clear(); // a new ride (or none): start a fresh trace
          rideId.current = id;
        }
        if (next.ride?.state === 'running' && powerW !== undefined) {
          trace.add(next.ride.positionSec, powerW);
          setTraceVersion((v) => v + 1);
        }
        setFrame(next);
      }),
    [trace, averager],
  );
  useEffect(() => {
    void window.api.overlay.getStatus().then(setStatus);
    return window.api.overlay.onStatus(setStatus);
  }, []);

  const clickThrough = status?.clickThrough ?? false;
  const rideState = frame?.ride?.state;
  const riding = rideState === 'running' || rideState === 'paused';

  return (
    <div className={clickThrough ? 'overlay click-through' : 'overlay'}>
      {!clickThrough && (
        <header className="handle" title="Drag to move">
          <span>⠿ trainer-overlay</span>
          <span className="hint">
            {status?.clickThroughShortcut &&
              `${status.clickThroughShortcut.replace(/Control/, 'Ctrl')}: click-through`}
          </span>
          {riding && (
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
            title="Hide overlay"
            onClick={() => void window.api.overlay.setVisible(false)}
          >
            ✕
          </button>
        </header>
      )}
      {frame ? (
        <div className={frame.ride ? 'body with-graph' : 'body'}>
          {frame.ride && <Graph ride={frame.ride} trace={trace} traceVersion={traceVersion} />}
          <MetricsPanel
            frame={frame}
            powerW={averageSec > 0 ? power.average : power.instant}
            powerLabel={averageSec > 0 ? `W · ${averageSec} s` : 'W'}
          />
        </div>
      ) : (
        <p className="waiting">Waiting for the main window…</p>
      )}
    </div>
  );
}

function Graph({
  ride,
  trace,
  traceVersion,
}: {
  ride: NonNullable<OverlayFrame['ride']>;
  trace: PowerTrace;
  traceVersion: number;
}) {
  const erg = describeErg(ride.mode);
  return (
    <div className="graph-wrap">
      <WorkoutGraph
        className="graph"
        workout={ride.workout}
        ftp={ride.ftp}
        positionSec={ride.positionSec}
        trace={trace}
        traceVersion={traceVersion}
      />
      <span className={erg.off ? 'step-label erg-off' : 'step-label'}>
        {erg.off ? erg.short : (ride.stepLabel ?? ride.state)}
      </span>
    </div>
  );
}
