import type { ErgMode, InstantTarget, Trainer, Workout } from '../../core';
import { useRide } from './useRide';

function clock(sec: number): string {
  const whole = Math.max(0, Math.ceil(sec));
  const m = Math.floor(whole / 60);
  return `${m}:${String(whole % 60).padStart(2, '0')}`;
}

function describeTarget(target: InstantTarget | null): string {
  if (!target) return '–';
  switch (target.kind) {
    case 'power':
      return `${Math.round(target.ftpFraction * 100)} % FTP`;
    case 'heartRate':
      return 'bpm' in target
        ? `${target.bpm} bpm`
        : `${Math.round(target.lthrFraction * 100)} % LTHR`;
    case 'free':
      return 'Free ride';
  }
}

/** What the trainer is doing, in words; `off` marks ERG as released. */
function describeErg(mode: ErgMode): { text: string; off: boolean } {
  switch (mode.kind) {
    case 'idle':
      return { text: '–', off: false };
    case 'erg':
      return { text: `ERG ${mode.watts} W`, off: false };
    case 'paused':
      return mode.watts === null
        ? { text: 'Paused · trainer unchanged', off: false }
        : { text: `Paused · ERG ${mode.watts} W`, off: false };
    case 'released': {
      const why = {
        heartRate: 'heart-rate step, ride to the target',
        free: 'free ride',
        finished: 'workout finished',
      }[mode.reason];
      return { text: `ERG off: ${why}`, off: true };
    }
  }
}

export function RidePanel({
  trainer,
  workout,
  ftp,
  connected,
}: {
  trainer: Trainer;
  workout: Workout;
  ftp: number;
  connected: boolean;
}) {
  const ride = useRide(trainer, workout, ftp);
  const view = ride.view;

  if (!view) {
    return (
      <div className="ride">
        <button onClick={ride.start} disabled={!connected}>
          Ride “{workout.name}”
        </button>
      </div>
    );
  }

  const { snapshot, mode, error } = view;
  const erg = describeErg(mode);
  const label =
    snapshot.stepIndex === null
      ? null
      : (snapshot.step?.label ?? `Step ${snapshot.stepIndex + 1}`) +
        ` (${snapshot.stepIndex + 1}/${workout.steps.length})`;
  const active = snapshot.state === 'running' || snapshot.state === 'paused';

  return (
    <div className="ride">
      <p>
        <strong>{workout.name}</strong> · {snapshot.state}
        {label && <> · {label}</>}
      </p>
      <dl className="metrics">
        <div>
          <dt>Lap left</dt>
          <dd>{clock(snapshot.lapRemainingSec)}</dd>
        </div>
        <div>
          <dt>Elapsed</dt>
          <dd>{clock(snapshot.elapsedSec)}</dd>
        </div>
        <div>
          <dt>Target</dt>
          <dd>{describeTarget(snapshot.target)}</dd>
        </div>
        <div>
          <dt>Trainer</dt>
          <dd className={erg.off ? 'erg-off' : undefined}>{erg.text}</dd>
        </div>
      </dl>
      <div className="row">
        {snapshot.state === 'running' && <button onClick={ride.pause}>Pause</button>}
        {snapshot.state === 'paused' && <button onClick={ride.resume}>Resume</button>}
        {active && <button onClick={ride.skipBack}>⏮ Back</button>}
        {active && <button onClick={ride.skipForward}>Skip ⏭</button>}
        <button onClick={ride.stop}>{active ? 'End ride' : 'Close'}</button>
      </div>
      {error && <p className="error">Trainer: {error}</p>}
    </div>
  );
}
