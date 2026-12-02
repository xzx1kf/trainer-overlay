import type { InstantTarget, Step, Workout } from './types';

export interface StepPosition {
  index: number;
  step: Step;
  /** Seconds since the start of this step. */
  stepElapsed: number;
  /** Seconds until the end of this step. */
  stepRemaining: number;
}

/** Total workout length in seconds. */
export function totalDuration(workout: Workout): number {
  return workout.steps.reduce((sum, step) => sum + step.durationSec, 0);
}

/**
 * The step active at `tSec` seconds into the workout.
 *
 * Steps cover half-open intervals `[start, end)`, so at a step edge the next
 * step is returned, and zero-length steps are never active. Returns
 * `undefined` before the start (t < 0), once the workout is over
 * (t >= total duration), and for NaN.
 */
export function stepAt(workout: Workout, tSec: number): StepPosition | undefined {
  if (!(tSec >= 0)) return undefined;

  let start = 0;
  for (const [index, step] of workout.steps.entries()) {
    const end = start + step.durationSec;
    if (tSec < end) {
      const stepElapsed = tSec - start;
      return { index, step, stepElapsed, stepRemaining: step.durationSec - stepElapsed };
    }
    start = end;
  }
  return undefined;
}

/**
 * The target at `tSec`. Ramps are linearly interpolated into a fixed power
 * target. Returns `undefined` outside the workout (see {@link stepAt}).
 */
export function targetAt(workout: Workout, tSec: number): InstantTarget | undefined {
  const position = stepAt(workout, tSec);
  if (!position) return undefined;

  const { target, durationSec } = position.step;
  if (target.kind !== 'powerRamp') return target;

  // durationSec > 0 here: zero-length steps are never active.
  const progress = position.stepElapsed / durationSec;
  return { kind: 'power', ftpFraction: target.from + (target.to - target.from) * progress };
}

/**
 * Watts for an instant target at the given FTP, rounded to an integer for the
 * trainer. Heart-rate and free targets have no wattage and return `undefined`
 * (ERG for HR targets comes later). Resolve ramps with {@link targetAt} first.
 */
export function toWatts(target: InstantTarget, ftp: number): number | undefined {
  if (!(Number.isFinite(ftp) && ftp > 0)) {
    throw new RangeError(`FTP must be a positive number of watts, got ${ftp}`);
  }
  switch (target.kind) {
    case 'power':
      return Math.round(target.ftpFraction * ftp);
    case 'heartRate':
    case 'free':
      return undefined;
  }
}
