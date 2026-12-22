import { formatDuration, summarizeWorkout, type Workout } from '../../core';
import type { RideCommand } from '../../preload/api';
import { stepLabel } from './overlayFrame';
import { describeErg, describeTarget, formatIntensity } from './rideFormat';
import { RideUploadStatus } from './RideUploadStatus';
import type { RideControls, RideSaveStatus } from './useRide';

/** Where the last ride's .fit file went, with ways to get at it. */
function RideFileStatus({ ride }: { ride: RideControls }) {
  const save: RideSaveStatus | null = ride.lastSave;
  if (!save) return null;
  switch (save.status) {
    case 'saving':
      return <p className="muted">Saving the ride…</p>;
    case 'empty':
      return <p className="muted">Nothing was recorded, so no file was saved.</p>;
    case 'failed':
      return <p className="error">Could not save the ride: {save.error}</p>;
    case 'saved':
      return (
        <>
          <div className="row ride-file">
            <span className="muted">
              Saved <strong>{save.file.fileName}</strong>
            </span>
            <button onClick={ride.exportLast}>Export .fit…</button>
            <button onClick={ride.showLastInFolder}>Show in folder</button>
          </div>
          <RideUploadStatus path={save.file.path} />
        </>
      );
  }
}

const SHORTCUT_LABELS: Record<RideCommand, string> = {
  togglePause: 'pause/resume',
  skipForward: 'next step',
  skipBack: 'previous step',
  intensityUp: 'intensity +1 %',
  intensityDown: 'intensity −1 %',
};

export function RidePanel({
  ride,
  workout,
  connected,
  heartRateConnected,
  onStart,
  shortcuts,
}: {
  ride: RideControls;
  /** The workout that Start would ride; `null` when none is open. */
  workout: Workout | null;
  connected: boolean;
  /** A heart-rate strap is connected (heart-rate steps need one). */
  heartRateConnected: boolean;
  /** Start riding `workout`. */
  onStart: (workout: Workout) => void;
  shortcuts: Record<RideCommand, string | null> | null;
}) {
  const view = ride.view;

  if (!view) {
    const needsStrap =
      workout !== null && !heartRateConnected && summarizeWorkout(workout).heartRateSec > 0;
    return (
      <div className="ride">
        <button
          className="start-button"
          onClick={() => workout && onStart(workout)}
          disabled={!connected || !workout}
        >
          Start ride
        </button>
        {!workout && <p className="muted">Pick a workout above first.</p>}
        {workout && !connected && <p className="muted">Connect the trainer first.</p>}
        {needsStrap && (
          <p className="muted">
            This workout has heart-rate steps: connect the HR strap to ride them on heart rate.
          </p>
        )}
        <RideFileStatus ride={ride} />
      </div>
    );
  }

  const { snapshot, mode, intensity, error } = view;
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
          <dd className={erg.warn ? 'erg-warn' : erg.off ? 'erg-off' : undefined}>{erg.text}</dd>
        </div>
      </dl>
      <div className="row">
        {snapshot.state === 'running' && <button onClick={ride.pause}>Pause</button>}
        {snapshot.state === 'paused' && <button onClick={ride.resume}>Resume</button>}
        {active && <button onClick={ride.skipBack}>⏮ Back</button>}
        {active && <button onClick={ride.skipForward}>Skip ⏭</button>}
        <button onClick={ride.stop}>{active ? 'End ride' : 'Close'}</button>
      </div>
      {active && (
        <div className="row intensity">
          <button onClick={ride.intensityDown} title="Lower the power targets by 1 %">
            −1 %
          </button>
          <span className={intensity === 1 ? 'muted' : undefined}>
            Intensity <strong>{formatIntensity(intensity)}</strong>
          </span>
          <button onClick={ride.intensityUp} title="Raise the power targets by 1 %">
            +1 %
          </button>
        </div>
      )}
      {error && <p className="error">Trainer: {error}</p>}
      {snapshot.state === 'finished' && <RideFileStatus ride={ride} />}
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
