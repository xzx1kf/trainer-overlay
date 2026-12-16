/**
 * Format-agnostic workout model. Parsers (.zwo, later intervals.icu) produce
 * this; the player and ERG logic consume it.
 *
 * Units: durations in seconds, power as a fraction of FTP (0.75 = 75 %),
 * heart rate in bpm or as a fraction of LTHR, cadence in rpm.
 */

/** Hold a fixed fraction of FTP. */
export interface PowerTarget {
  kind: 'power';
  ftpFraction: number;
}

/** Ramp linearly from one FTP fraction to another over the step. */
export interface PowerRampTarget {
  kind: 'powerRamp';
  from: number;
  to: number;
}

/** Hold an absolute heart rate. */
export interface HeartRateBpmTarget {
  kind: 'heartRate';
  bpm: number;
}

/** Hold a fraction of lactate threshold heart rate (0.9 = 90 % LTHR). */
export interface HeartRateLthrTarget {
  kind: 'heartRate';
  lthrFraction: number;
}

export type HeartRateTarget = HeartRateBpmTarget | HeartRateLthrTarget;

/** No target: the rider chooses (free ride). */
export interface FreeTarget {
  kind: 'free';
}

export type Target = PowerTarget | PowerRampTarget | HeartRateTarget | FreeTarget;

/** A target at a single instant: ramps are resolved to a fixed power. */
export type InstantTarget = Exclude<Target, PowerRampTarget>;

export interface Step {
  durationSec: number;
  target: Target;
  /** Suggested cadence in rpm. */
  cadence?: number;
  /** Text shown to the rider during the step, e.g. "Sweet spot 2/3". */
  label?: string;
}

export interface Workout {
  name: string;
  description?: string;
  steps: Step[];
  /** Where it came from, when that matters after loading. */
  source?: {
    /** A planned workout on intervals.icu: the ride is uploaded paired with it (#48). */
    intervalsEventId: number;
  };
}
