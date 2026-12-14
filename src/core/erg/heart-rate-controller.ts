/**
 * Heart-rate ERG (#47): pick the trainer's power target so that heart rate
 * settles at a target, for workout steps with a heart-rate target.
 *
 * Heart rate answers a change in power slowly (30–60 s to most of the way),
 * so the controller:
 *
 * - moves the power gradually, at a limited rate (default 0.5 W/s up,
 *   1 W/s down), never by a jump;
 * - steers by where heart rate is heading, not only where it is: the error
 *   is taken against heart rate projected {@link HeartRateControllerOptions.lookaheadSec}
 *   ahead along its recent trend, so the power stops rising before the
 *   heart overshoots;
 * - drops quickly (default 3 W/s) while heart rate is well above the target;
 * - keeps power within a range (default 40–85 % FTP);
 * - holds the last power, and says so, when there is no heart rate. It never
 *   guesses one.
 *
 * Pure: time comes in with each update, so it runs the same in tests and live.
 */

export interface HeartRateControllerOptions {
  /** Lowest power, in watts. */
  minWatts: number;
  /** Highest power, in watts. */
  maxWatts: number;
  /** Power to start from; clamped into the range. */
  initialWatts: number;
  /** W/s of power change per bpm of (projected) error. Default 0.05. */
  gain?: number;
  /** Fastest rise, W/s. Default 0.5 (30 W a minute). */
  maxRiseWattsPerSec?: number;
  /** Fastest fall in normal control, W/s. Default 1. */
  maxFallWattsPerSec?: number;
  /** Heart rate this far above the target, in bpm, drops power fast. Default 8. */
  highMarginBpm?: number;
  /** How fast power drops while heart rate is too high, W/s. Default 3. */
  highFallWattsPerSec?: number;
  /** Errors within ± this many bpm count as on target. Default 1. */
  deadbandBpm?: number;
  /** How far ahead to project the heart-rate trend, s. Default 20. */
  lookaheadSec?: number;
  /** Time constant of the heart-rate trend estimate, s. Default 8. */
  trendTimeConstantSec?: number;
}

export type HeartRateControlStatus =
  /** Adjusting (or holding) power to reach the target. */
  | 'tracking'
  /** Heart rate is well above the target: dropping power fast. */
  | 'tooHigh'
  /** No heart rate (no strap, no contact): holding the last power. */
  | 'noHeartRate';

export interface HeartRateControlInput {
  /** Monotonic time in seconds. */
  timeSec: number;
  /** Current heart rate, or `null` when there is none. */
  heartRateBpm: number | null;
  targetBpm: number;
}

export interface HeartRateControlOutput {
  /** Power to send, whole watts. */
  watts: number;
  status: HeartRateControlStatus;
}

/** Longest gap between updates that still counts as continuous, s. */
const MAX_DT_SEC = 5;

export class HeartRateController {
  private readonly gain: number;
  private readonly maxRise: number;
  private readonly maxFall: number;
  private readonly highMargin: number;
  private readonly highFall: number;
  private readonly deadband: number;
  private readonly lookahead: number;
  private readonly trendTau: number;

  private minWatts: number;
  private maxWatts: number;
  /** Unrounded power, so slow rates still add up. */
  private power: number;
  private lastTimeSec: number | undefined;
  private lastBpm: number | undefined;
  /** Smoothed heart-rate trend, bpm/s. */
  private trend = 0;
  private _status: HeartRateControlStatus = 'tracking';

  constructor(options: HeartRateControllerOptions) {
    this.gain = positive(options.gain ?? 0.05, 'gain');
    this.maxRise = positive(options.maxRiseWattsPerSec ?? 0.5, 'maxRiseWattsPerSec');
    this.maxFall = positive(options.maxFallWattsPerSec ?? 1, 'maxFallWattsPerSec');
    this.highMargin = positive(options.highMarginBpm ?? 8, 'highMarginBpm');
    this.highFall = positive(options.highFallWattsPerSec ?? 3, 'highFallWattsPerSec');
    this.deadband = nonNegative(options.deadbandBpm ?? 1, 'deadbandBpm');
    this.lookahead = nonNegative(options.lookaheadSec ?? 20, 'lookaheadSec');
    this.trendTau = positive(options.trendTimeConstantSec ?? 8, 'trendTimeConstantSec');
    [this.minWatts, this.maxWatts] = checkRange(options.minWatts, options.maxWatts);
    if (!Number.isFinite(options.initialWatts)) {
      throw new RangeError(`initialWatts must be a number, got ${options.initialWatts}`);
    }
    this.power = this.clamp(options.initialWatts);
  }

  /** Current power target, whole watts. */
  get watts(): number {
    return Math.round(this.power);
  }

  get status(): HeartRateControlStatus {
    return this._status;
  }

  /** Change the power range (e.g. FTP changed); the power is clamped into it. */
  setRange(minWatts: number, maxWatts: number): void {
    [this.minWatts, this.maxWatts] = checkRange(minWatts, maxWatts);
    this.power = this.clamp(this.power);
  }

  /**
   * Forget timing and trend (after a pause): the next update starts afresh
   * from the current power.
   */
  suspend(): void {
    this.lastTimeSec = undefined;
    this.lastBpm = undefined;
    this.trend = 0;
  }

  update(input: HeartRateControlInput): HeartRateControlOutput {
    const { timeSec, heartRateBpm: bpm, targetBpm } = input;
    const dt = this.lastTimeSec === undefined ? 0 : timeSec - this.lastTimeSec;
    this.lastTimeSec = timeSec;

    if (bpm === null || !Number.isFinite(bpm) || bpm <= 0) {
      // Hold. The trend restarts when heart rate comes back.
      this.lastBpm = undefined;
      this.trend = 0;
      this._status = 'noHeartRate';
      return { watts: this.watts, status: this._status };
    }

    if (dt > 0 && dt <= MAX_DT_SEC && this.lastBpm !== undefined) {
      const slope = (bpm - this.lastBpm) / dt;
      this.trend += (slope - this.trend) * (1 - Math.exp(-dt / this.trendTau));
    } else if (dt > MAX_DT_SEC) {
      this.trend = 0;
    }
    this.lastBpm = bpm;
    const step = Math.min(Math.max(dt, 0), MAX_DT_SEC);

    let rate: number;
    if (bpm > targetBpm + this.highMargin) {
      this._status = 'tooHigh';
      rate = -this.highFall;
    } else {
      this._status = 'tracking';
      const projected = bpm + this.trend * this.lookahead;
      const error = targetBpm - projected;
      rate =
        Math.abs(error) <= this.deadband
          ? 0
          : Math.min(this.maxRise, Math.max(-this.maxFall, this.gain * error));
    }
    this.power = this.clamp(this.power + rate * step);
    return { watts: this.watts, status: this._status };
  }

  private clamp(watts: number): number {
    return Math.min(this.maxWatts, Math.max(this.minWatts, watts));
  }
}

function checkRange(minWatts: number, maxWatts: number): [number, number] {
  if (!(Number.isFinite(minWatts) && minWatts >= 0)) {
    throw new RangeError(`minWatts must be >= 0, got ${minWatts}`);
  }
  if (!(Number.isFinite(maxWatts) && maxWatts >= minWatts)) {
    throw new RangeError(`maxWatts must be >= minWatts, got ${maxWatts}`);
  }
  return [minWatts, maxWatts];
}

function positive(value: number, name: string): number {
  if (!(Number.isFinite(value) && value > 0)) {
    throw new RangeError(`${name} must be > 0, got ${value}`);
  }
  return value;
}

function nonNegative(value: number, name: string): number {
  if (!(Number.isFinite(value) && value >= 0)) {
    throw new RangeError(`${name} must be >= 0, got ${value}`);
  }
  return value;
}
