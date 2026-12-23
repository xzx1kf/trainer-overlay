import { summarizeWorkout, type Workout } from '../../core';
import { RideFileStatus } from './RideFileStatus';
import { isSimulated } from './StatusBar';
import type { TrainerSession } from './useTrainerSession';

/**
 * The bottom of the main window before a ride: one button for the next thing
 * to do (connect the trainer, then start), and what to know before pressing it.
 */
export function StartBar({
  session,
  workout,
  heartRateConnected,
  pickerBusy,
  minimizes,
}: {
  session: TrainerSession;
  /** The workout that Start would ride; `null` when none is open. */
  workout: Workout | null;
  /** A heart-rate strap is connected (heart-rate steps need one). */
  heartRateConnected: boolean;
  /** Another device's picker is open. */
  pickerBusy: boolean;
  /** This window minimises when a ride starts (a setting). */
  minimizes: boolean;
}) {
  const connected = session.state === 'connected';
  const needsStrap =
    workout !== null && !heartRateConnected && summarizeWorkout(workout).heartRateSec > 0;
  const hint = !workout
    ? 'Pick a workout first.'
    : needsStrap
      ? 'This workout has heart-rate steps: connect the HR strap to ride them on heart rate.'
      : connected && minimizes
        ? 'This window minimises when the ride starts.'
        : null;

  return (
    <>
      <RideFileStatus ride={session.ride} />
      <footer className="action-bar">
        {connected ? (
          <button
            className="primary"
            disabled={!workout}
            onClick={() => workout && session.startRide(workout)}
          >
            Start ride
          </button>
        ) : (
          <button
            className="primary"
            disabled={session.state === 'connecting' || session.picking || pickerBusy}
            onClick={session.connect}
          >
            {session.state === 'connecting' || session.picking
              ? 'Connecting…'
              : isSimulated(session)
                ? 'Connect simulated trainer'
                : 'Connect trainer'}
          </button>
        )}
        {hint && <p className="hint">{hint}</p>}
      </footer>
    </>
  );
}
