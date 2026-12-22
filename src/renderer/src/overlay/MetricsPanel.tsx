import {
  formatDuration,
  formatInteger,
  MISSING,
  powerZone,
  type OverlayLayout,
} from '../../../core';
import type { OverlayFrame } from '../../../preload/api';
import { formatIntensity } from '../rideFormat';

type Ride = NonNullable<OverlayFrame['ride']>;

interface TargetCell {
  label: string;
  value: string;
  off?: boolean;
  warn?: boolean;
}

/** The target cell: watts in ERG, otherwise why there are none. */
function targetCell(ride: Ride | null): TargetCell {
  const plain = (value: string): TargetCell => ({ label: 'Target', value });
  if (!ride) return plain(MISSING);
  const { mode } = ride;
  switch (mode.kind) {
    case 'idle':
      return plain(MISSING);
    case 'erg':
      // Off-plan (#70): the label becomes the intensity, e.g. "97%" over the
      // watts; "Target 97%" doesn't fit a tile on one line.
      return ride.intensity === 1
        ? plain(String(mode.watts))
        : { label: formatIntensity(ride.intensity, true), value: String(mode.watts) };
    case 'heartRate':
      // "HR ERG ♥130" over the watts it is holding. Without HR the label says
      // so and the value stays just the watts, which fits the narrowest tile.
      return {
        label: `${mode.status === 'noHeartRate' ? 'no HR' : 'HR ERG'} ♥${mode.targetBpm}`,
        value: String(mode.watts),
        warn: mode.status !== 'tracking',
      };
    case 'paused':
      return plain('pause');
    case 'released':
      return { label: 'Target', value: mode.reason === 'free' ? 'free' : 'done', off: true };
  }
}

function Metric({
  label,
  value,
  off,
  warn,
}: {
  label: string;
  value: string;
  off?: boolean;
  warn?: boolean;
}) {
  return (
    <div className={warn ? 'metric warn' : off ? 'metric off' : 'metric'}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/**
 * The overlay's numbers: power large, then target, cadence, heart rate and
 * the three clocks. Missing data shows as `--`. Horizontal puts power on the
 * left and the rest in a grid beside it; vertical (#57) puts power on top and
 * the rest in one column below.
 */
export function MetricsPanel({
  frame,
  layout = 'horizontal',
  powerW,
  powerLabel,
}: {
  frame: OverlayFrame;
  layout?: OverlayLayout;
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
    <div className={`metrics-panel ${layout}`}>
      <div className="power-cell" data-zone={zone ?? undefined}>
        <span className="value">{formatInteger(powerW)}</span>
        <span className="label">{powerLabel}</span>
      </div>
      <dl className="metric-grid">
        <Metric {...target} />
        <Metric label="RPM" value={formatInteger(frame.data?.cadenceRpm)} />
        <Metric label="BPM" value={formatInteger(frame.data?.heartRateBpm)} />
        <Metric label="Lap" value={ride ? formatDuration(ride.lapElapsedSec) : MISSING} />
        <Metric label="Left" value={ride ? formatDuration(ride.lapRemainingSec, 'up') : MISSING} />
        <Metric label="Time" value={ride ? formatDuration(ride.elapsedSec) : MISSING} />
      </dl>
    </div>
  );
}
