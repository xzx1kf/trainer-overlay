/**
 * A heart that answers power the way a rider's does, roughly: after a short
 * delay, heart rate moves toward a steady value for the power with a
 * first-order lag (time constant ~40 s, so 30–60 s to get most of the way),
 * and drifts upward slowly over a long effort. For testing the heart-rate
 * ERG controller and for the simulated trainer.
 */
export interface SimulatedHeartOptions {
  /** Heart rate with no power, bpm. Default 60. */
  restingBpm?: number;
  /** Steady-state rise per watt, bpm/W. Default 0.45 (150 W → ~128 bpm). */
  bpmPerWatt?: number;
  /** Lag time constant, s. Default 40. */
  timeConstantSec?: number;
  /** Delay before the heart starts to respond, s. Default 8. */
  delaySec?: number;
  /** Cardiac drift: steady-state rise per minute of riding, bpm/min. Default 0. */
  driftBpmPerMin?: number;
  /** Heart rate at the start, bpm. Default the resting rate. */
  initialBpm?: number;
}

export class SimulatedHeart {
  private readonly resting: number;
  private readonly bpmPerWatt: number;
  private readonly tau: number;
  private readonly delay: number;
  private readonly drift: number;
  private bpm: number;
  /** The power the starting heart rate is steady for, until the delay has passed. */
  private readonly startWatts: number;
  private elapsed = 0;
  /** Recent power, oldest first: [time, watts]. */
  private history: [number, number][] = [];

  constructor(options: SimulatedHeartOptions = {}) {
    this.resting = options.restingBpm ?? 60;
    this.bpmPerWatt = options.bpmPerWatt ?? 0.45;
    this.tau = options.timeConstantSec ?? 40;
    this.delay = options.delaySec ?? 8;
    this.drift = options.driftBpmPerMin ?? 0;
    this.bpm = options.initialBpm ?? this.resting;
    this.startWatts = Math.max(0, (this.bpm - this.resting) / this.bpmPerWatt);
  }

  /** Heart rate now, bpm (unrounded). */
  get heartRateBpm(): number {
    return this.bpm;
  }

  /** Steady-state heart rate for a power, bpm (ignoring drift). */
  steadyBpm(watts: number): number {
    return this.resting + this.bpmPerWatt * watts;
  }

  /** Advance `dtSec` with the rider producing `watts`. Returns the new heart rate. */
  step(watts: number, dtSec: number): number {
    if (!(dtSec > 0)) return this.bpm;
    this.elapsed += dtSec;
    this.history.push([this.elapsed, watts]);
    // The power the heart is answering now: what was ridden `delay` s ago.
    const at = this.elapsed - this.delay;
    while (this.history.length > 1 && this.history[1]![0] <= at) this.history.shift();
    const delayed = this.history[0]![0] <= at ? this.history[0]![1] : this.startWatts;
    const goal = this.steadyBpm(delayed) + (this.drift * this.elapsed) / 60;
    this.bpm += (goal - this.bpm) * (1 - Math.exp(-dtSec / this.tau));
    return this.bpm;
  }
}
