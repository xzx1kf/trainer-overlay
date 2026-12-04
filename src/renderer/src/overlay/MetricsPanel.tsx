import { formatDuration, formatInteger, MISSING, powerZone } from '../../../core';
import type { OverlayFrame } from '../../../preload/api';

type Ride = NonNullable<OverlayFrame['ride']>;

/** The target cell: watts in ERG, otherwise why there are none. */
function targetCell(ride: Ride | null): { value: string; off: boolean } {
  if (!ride) return { value: MISSING, off: false };
  const { mode, target } = ride;
  switch (mode.kind) {
    case 'idle':
      return { value: MISSING, off: false };
    case 'erg':
      return { value: String(mode.watts), off: false };
    case 'paused':
      return { value: 'pause', off: false };
    case 'released':
      switch (mode.reason) {
        case 'heartRate': {
          if (target?.kind !== 'heartRate') return { value: 'HR', off: true };
          const hr = 'bpm' in target ? target.bpm : `${Math.round(target.lthrFraction * 100)}%`;
          return { value: `♥${hr}`, off: true };
        }
        case 'free':
          return { value: 'free', off: true };
        case 'finished':
          return { value: 'done', off: true };
      }
  }
}

function Metric({ label, value, off }: { label: string; value: string; off?: boolean }) {
  return (
    <div className={off ? 'metric off' : 'metric'}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/**
 * The overlay's numbers: power large, then target, cadence, heart rate and
 * the three clocks. Missing data shows as `--`.
 */
export function MetricsPanel({
  frame,
  powerW,
  powerLabel,
}: {
  frame: OverlayFrame;
  /** Power to show (instant or averaged), `undefined` when there is none. */
  powerW: number | undefined;
  /** e.g. "W · 3 s". */
  powerLabel: string;
}) {
  const ride = frame.ride;
  const target = targetCell(ride);
  // The current power zone, during a ride; themes may colour the power tile by it.
  const zone = ride && powerW !== undefined && ride.ftp > 0 ? powerZone(powerW / ride.ftp) : null;
  return (
    <div className="metrics-panel">
      <div className="power-cell" data-zone={zone ?? undefined}>
        <span className="value">{formatInteger(powerW)}</span>
        <span className="label">{powerLabel}</span>
      </div>
      <dl className="metric-grid">
        <Metric label="Target" value={target.value} off={target.off} />
        <Metric label="RPM" value={formatInteger(frame.data?.cadenceRpm)} />
        <Metric label="BPM" value={formatInteger(frame.data?.heartRateBpm)} />
        <Metric label="Lap" value={ride ? formatDuration(ride.lapElapsedSec) : MISSING} />
        <Metric label="Left" value={ride ? formatDuration(ride.lapRemainingSec, 'up') : MISSING} />
        <Metric label="Time" value={ride ? formatDuration(ride.elapsedSec) : MISSING} />
      </dl>
    </div>
  );
}
