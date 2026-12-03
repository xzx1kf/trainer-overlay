import { formatDuration, type Workout } from '../../core';
import type { RideCommand } from '../../preload/api';
import { stepLabel } from './overlayFrame';
import { describeErg, describeTarget } from './rideFormat';
import type { RideControls } from './useRide';

const SHORTCUT_LABELS: Record<RideCommand, string> = {
  togglePause: 'pause/resume',
  skipForward: 'next step',
  skipBack: 'previous step',
};

export function RidePanel({
  ride,
  workout,
  connected,
  onStart,
  shortcuts,
}: {
  ride: RideControls;
  /** The workout that Start would ride; `null` when none is open. */
  workout: Workout | null;
  connected: boolean;
  /** Start riding `workout`. */
  onStart: (workout: Workout) => void;
  shortcuts: Record<RideCommand, string | null> | null;
}) {
  const view = ride.view;

  if (!view) {
    return (
      <div className="ride">
        <button onClick={() => workout && onStart(workout)} disabled={!connected || !workout}>
          {workout ? `Start ride: ${workout.name}` : 'Start ride'}
        </button>
        {!workout && <p className="muted">Open a workout above first.</p>}
        {workout && !connected && <p className="muted">Connect the trainer first.</p>}
      </div>
    );
  }

  const { snapshot, mode, error } = view;
  const ridden = view.workout;
  const erg = describeErg(mode);
  const label = stepLabel(snapshot, ridden);
  const active = snapshot.state === 'running' || snapshot.state === 'paused';

  return (
    <div className="ride">
      <p>
        <strong>{ridden.name}</strong> · {snapshot.state}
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
      {active && shortcuts && (
        <p className="muted">
          Shortcuts (work over a fullscreen video):{' '}
          {(Object.keys(SHORTCUT_LABELS) as RideCommand[])
            .filter((command) => shortcuts[command])
            .map(
              (command) =>
                `${shortcuts[command]!.replace('Control', 'Ctrl')} ${SHORTCUT_LABELS[command]}`,
            )
            .join(' · ')}
        </p>
      )}
    </div>
  );
}
