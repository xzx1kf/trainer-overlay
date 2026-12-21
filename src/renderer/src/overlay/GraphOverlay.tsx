import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  OVERLAY_THEME_SPECS,
  TimelineTrace,
  type OverlayTheme,
  type Settings,
} from '../../../core';
import type { OverlayFrame } from '../../../preload/api';
import { WorkoutGraph } from '../graph/WorkoutGraph';
import { describeErg, formatIntensity } from '../rideFormat';

type HrRange = Pick<Settings, 'restingHr' | 'maxHr'>;

/**
 * The graph overlay: the workout profile with live power, heart rate and the
 * progress cursor. Records its own traces from the live frames.
 */
export function GraphOverlay({ frame, theme }: { frame: OverlayFrame; theme: OverlayTheme }) {
  const [trace] = useState(() => new TimelineTrace());
  const [hrTrace] = useState(() => new TimelineTrace());
  const [traceVersion, setTraceVersion] = useState(0);
  const rideId = useRef<number | null>(null);
  const [hrRange, setHrRange] = useState<HrRange>({
    restingHr: DEFAULT_SETTINGS.restingHr,
    maxHr: DEFAULT_SETTINGS.maxHr,
  });

  useEffect(() => {
    const apply = (s: Settings) =>
      // Keep the same object while unchanged, so the graph doesn't redraw for nothing.
      setHrRange((r) =>
        r.restingHr === s.restingHr && r.maxHr === s.maxHr
          ? r
          : { restingHr: s.restingHr, maxHr: s.maxHr },
      );
    void window.api.settings.get().then(apply);
    return window.api.settings.onChanged(apply);
  }, []);

  // Record from every frame, not just the ones that cause a render.
  useEffect(
    () =>
      window.api.overlay.onFrame((next) => {
        const id = next.ride?.id ?? null;
        if (id !== rideId.current) {
          // A new ride (or none): start fresh traces.
          trace.clear();
          hrTrace.clear();
          rideId.current = id;
        }
        if (next.ride?.state !== 'running') return;
        const powerW = next.data?.powerW;
        const bpm = next.data?.heartRateBpm;
        if (powerW !== undefined) trace.add(next.ride.positionSec, powerW);
        if (bpm !== undefined) hrTrace.add(next.ride.positionSec, bpm);
        if (powerW !== undefined || bpm !== undefined) setTraceVersion((v) => v + 1);
      }),
    [trace, hrTrace],
  );

  const ride = frame.ride;
  if (!ride) {
    return (
      <div className="body">
        <p className="placeholder">The workout graph appears when a ride starts.</p>
      </div>
    );
  }

  const erg = describeErg(ride.mode);
  const offPlan = ride.intensity === 1 ? null : formatIntensity(ride.intensity);
  return (
    <div className="body with-graph">
      <div className="graph-wrap">
        <WorkoutGraph
          className="graph"
          workout={ride.workout}
          ftp={ride.ftp}
          positionSec={ride.positionSec}
          trace={trace}
          hrTrace={hrTrace}
          hrRange={hrRange}
          traceVersion={traceVersion}
          lines={OVERLAY_THEME_SPECS[theme].graph}
          adjust={{ intensity: ride.intensity, fromSec: Math.floor(ride.positionSec) }}
        />
        <span
          className={
            erg.warn ? 'step-label erg-warn' : erg.off ? 'step-label erg-off' : 'step-label'
          }
        >
          {erg.off || erg.warn
            ? erg.short
            : ride.mode.kind === 'heartRate'
              ? [ride.stepLabel, erg.short].filter(Boolean).join(' · ')
              : [ride.stepLabel ?? ride.state, offPlan].filter(Boolean).join(' · ')}
        </span>
      </div>
    </div>
  );
}
