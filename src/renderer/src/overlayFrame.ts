import type { ConnectionState, PlayerSnapshot, Trainer, TrainerData, Workout } from '../../core';
import type { OverlayFrame } from '../../preload/api';
import type { RideView } from './useRide';

/** "Interval 2/6 (4/15)": the step's label (or number) and its position. */
export function stepLabel(snapshot: PlayerSnapshot, workout: Workout): string | null {
  if (snapshot.stepIndex === null) return null;
  const name = snapshot.step?.label ?? `Step ${snapshot.stepIndex + 1}`;
  return `${name} (${snapshot.stepIndex + 1}/${workout.steps.length})`;
}

/** Everything the overlay shows, as plain data that can cross IPC. */
export function buildOverlayFrame(
  trainer: Trainer,
  state: ConnectionState,
  latest: TrainerData | null,
  ftp: number,
  ride: RideView | null,
): OverlayFrame {
  return {
    trainer: { name: trainer.name, state },
    data: latest && {
      timestamp: latest.timestamp,
      powerW: latest.powerW,
      ...(latest.cadenceRpm !== undefined ? { cadenceRpm: latest.cadenceRpm } : {}),
      ...(latest.heartRateBpm !== undefined ? { heartRateBpm: latest.heartRateBpm } : {}),
    },
    ride: ride && {
      id: ride.id,
      workout: ride.workout,
      ftp,
      workoutName: ride.workout.name,
      state: ride.snapshot.state,
      stepLabel: stepLabel(ride.snapshot, ride.workout),
      elapsedSec: ride.snapshot.elapsedSec,
      positionSec: ride.snapshot.positionSec,
      lapElapsedSec: ride.snapshot.lapElapsedSec,
      lapRemainingSec: ride.snapshot.lapRemainingSec,
      target: ride.snapshot.target,
      mode: ride.mode,
    },
  };
}
