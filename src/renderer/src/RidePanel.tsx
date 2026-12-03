import type { Workout } from '../../core';
import { stepLabel } from './overlayFrame';
import { formatDuration } from '../../core';
import { describeErg, describeTarget } from './rideFormat';
import type { RideControls } from './useRide';

export function RidePanel({
  ride,
  workout,
  connected,
}: {
  ride: RideControls;
  workout: Workout;
  connected: boolean;
}) {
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
  const label = stepLabel(snapshot, workout);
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
          <dd>{formatDuration(snapshot.lapRemainingSec, 'up')}</dd>
        </div>
        <div>
          <dt>Elapsed</dt>
          <dd>{formatDuration(snapshot.elapsedSec)}</dd>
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
