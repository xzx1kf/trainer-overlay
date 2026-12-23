import { useEffect, useState } from 'react';
import {
  formatDuration,
  formatInteger,
  profileLabels,
  TimelineTrace,
  type LiveData,
} from '../../core';
import type { RideCommand } from '../../preload/api';
import { stepLabel } from './overlayFrame';
import { ProfileGraph } from './ProfileGraph';
import { describeErg, describeTarget, formatIntensity } from './rideFormat';
import { RideFileStatus } from './RideFileStatus';
import type { RideControls, RideView } from './useRide';

/** "151 W", or an en dash with no reading. */
function withUnit(value: number | undefined, unit: string): string {
  return value === undefined ? '–' : `${formatInteger(value)} ${unit}`;
}

/** The target now: watts while ERG holds them, else the step's own target. */
function targetText({ mode, snapshot }: RideView): string {
  return mode.kind === 'erg' ? `${mode.watts} W` : describeTarget(snapshot.target);
}

/**
 * The main window during a ride, for whoever brings it back from the video
 * (or rides without the overlays): time left, live numbers, the profile and
 * the controls. Mount one per ride, so each starts with an empty trace.
 */
export function RidePanel({
  ride,
  view,
  live,
  ftp,
  shortcuts,
}: {
  ride: RideControls;
  view: RideView;
  live: LiveData | null;
  ftp: number;
  shortcuts: Record<RideCommand, string | null> | null;
}) {
  const { snapshot, mode, intensity, error, workout } = view;
  const { state, positionSec } = snapshot;
  const active = state === 'running' || state === 'paused';

  const [trace] = useState(() => new TimelineTrace());
  const powerW = live?.powerW;
  useEffect(() => {
    if (state === 'running' && powerW !== undefined) trace.add(positionSec, powerW);
  }, [trace, state, positionSec, powerW]);

  const erg = describeErg(mode);
  const next = profileLabels(workout, ftp, { intensity, fromSec: Math.floor(positionSec) }).find(
    (l) => l.startSec > positionSec,
  );

  /** A tooltip with the shortcut, which also works over a fullscreen video. */
  const tip = (text: string, command: RideCommand) => {
    const keys = shortcuts?.[command]?.replace('Control', 'Ctrl');
    return keys ? `${text} (${keys})` : text;
  };

  const metrics = [
    ['Target', targetText(view)],
    ['Power', withUnit(powerW, 'W')],
    ['Heart rate', withUnit(live?.heartRateBpm, 'bpm')],
    ['Elapsed', formatDuration(snapshot.elapsedSec)],
  ] as const;

  return (
    <>
      <section className="stage">
        <div className="ride-head">
          <div>
            <h1 className="ride-step">
              {active ? (stepLabel(snapshot, workout) ?? workout.name) : workout.name}
              {state === 'paused' && ', paused'}
            </h1>
            <div className={active ? 'lap-left' : 'lap-left done'}>
              {active ? formatDuration(snapshot.lapRemainingSec, 'up') : 'Finished'}
            </div>
            {active && (
              <p className="muted">
                {!next
                  ? 'Last step'
                  : next.kind === 'free'
                    ? `Then ${next.duration} free ride`
                    : `Then ${next.duration} at ${next.target}`}
              </p>
            )}
          </div>
          <dl className="ride-metrics">
            {metrics.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>

                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        {active && (erg.off || erg.warn || mode.kind === 'heartRate') && (
          <p className={erg.warn ? 'notice erg-warn' : erg.off ? 'notice erg-off' : 'notice'}>
            {erg.text}
          </p>
        )}
        {error && <p className="notice error">Trainer: {error}</p>}
        <ProfileGraph workout={workout} ftp={ftp} ride={{ positionSec, intensity, trace }} />
      </section>

      {state === 'finished' && <RideFileStatus ride={ride} />}
      <footer className="action-bar">
        {active ? (
          <>
            <button
              className="primary"
              onClick={ride.togglePause}
              title={tip(state === 'paused' ? 'Resume' : 'Pause', 'togglePause')}
            >
              {state === 'paused' ? 'Resume' : 'Pause'}
            </button>
            <div className="button-pair">
              <button onClick={ride.skipBack} title={tip('Previous step', 'skipBack')}>
                Back
              </button>
              <button onClick={ride.skipForward} title={tip('Next step', 'skipForward')}>
                Skip
              </button>
            </div>
            <div className="intensity" role="group" aria-label="Intensity">
              <button
                onClick={ride.intensityDown}
                aria-label="Lower the power targets by 1 %"
                title={tip('Lower the power targets by 1 %', 'intensityDown')}
              >
                −
              </button>
              <span>Intensity {formatIntensity(intensity)}</span>
              <button
                onClick={ride.intensityUp}
                aria-label="Raise the power targets by 1 %"
                title={tip('Raise the power targets by 1 %', 'intensityUp')}
              >
                +
              </button>
            </div>
            <button className="link end" onClick={ride.stop}>
              End ride
            </button>
          </>
        ) : (
          <button className="primary" onClick={ride.stop}>
            Close
          </button>
        )}
      </footer>
    </>
  );
}
