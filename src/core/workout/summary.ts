import type { Workout } from './types';

export interface WorkoutSummary {
  totalSec: number;
  /** Steps with a duration (zero-length steps are not counted). */
  stepCount: number;
  /** Seconds with a power target (steady or ramp). */
  powerSec: number;
  /** Seconds with a heart-rate target. */
  heartRateSec: number;
  /** Seconds of free ride. */
  freeSec: number;
  /**
   * Estimated intensity factor over the power steps: the fourth-root mean of
   * the target intensity to the fourth power (how normalized power is
   * built), from the targets rather than a ride. `undefined` without power steps.
   */
  intensityFactor?: number;
  /** Estimated TSS of the power steps: hours × IF² × 100. */
  tss?: number;
}

/**
 * Totals and an intensity estimate for showing a workout before riding it.
 * HR and free-ride steps have no power target, so the estimate covers power
 * steps only (`powerSec`); callers should say so when the others exist.
 */
export function summarizeWorkout(workout: Workout): WorkoutSummary {
  let totalSec = 0;
  let stepCount = 0;
  let powerSec = 0;
  let heartRateSec = 0;
  let freeSec = 0;
  /** ∫ intensity⁴ dt over power steps. */
  let fourthPowerIntegral = 0;

  for (const { durationSec, target } of workout.steps) {
    totalSec += durationSec;
    if (durationSec <= 0) continue;
    stepCount++;
    switch (target.kind) {
      case 'power':
        powerSec += durationSec;
        fourthPowerIntegral += target.ftpFraction ** 4 * durationSec;
        break;
      case 'powerRamp':
        powerSec += durationSec;
        fourthPowerIntegral += meanFourthPower(target.from, target.to) * durationSec;
        break;
      case 'heartRate':
        heartRateSec += durationSec;
        break;
      case 'free':
        freeSec += durationSec;
        break;
    }
  }

  const summary: WorkoutSummary = { totalSec, stepCount, powerSec, heartRateSec, freeSec };
  if (powerSec > 0) {
    const intensityFactor = (fourthPowerIntegral / powerSec) ** 0.25;
    summary.intensityFactor = intensityFactor;
    summary.tss = (powerSec / 3600) * intensityFactor ** 2 * 100;
  }
  return summary;
}

/** Mean of x⁴ for x rising linearly from `a` to `b`: (b⁵ − a⁵) / (5 (b − a)). */
function meanFourthPower(a: number, b: number): number {
  if (Math.abs(b - a) < 1e-12) return a ** 4;
  return (b ** 5 - a ** 5) / (5 * (b - a));
}
