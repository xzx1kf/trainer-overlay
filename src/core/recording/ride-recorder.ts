/**
 * Records a ride for saving as an activity file: one sample per second of
 * riding, one lap per workout step, and timer stop/start events for pauses.
 *
 * Fed from the ride's tick (several times a second) with wall-clock times, so
 * it is pure and testable: no timers or clocks of its own.
 */
import type { PlayerState } from '../player/player';

export interface RecorderInput {
  /** Wall-clock time, Unix ms (`Date.now()`): activity files use real dates. */
  wallTimeMs: number;
  state: PlayerState;
  /** Current workout step, `null` when idle or finished. */
  stepIndex: number | null;
  /** Latest live data; fields absent when not known (no strap, not connected). */
  data: { powerW?: number; cadenceRpm?: number; heartRateBpm?: number } | null;
  /** Watts the trainer is told to hold in ERG; absent when ERG is off. */
  targetPowerW?: number;
}

/** One second of riding. */
export interface RideSample {
  /** Unix ms, on a whole second. */
  timeMs: number;
  powerW?: number;
  cadenceRpm?: number;
  heartRateBpm?: number;
  targetPowerW?: number;
}

export interface RecordedLap {
  startMs: number;
  endMs: number;
  /** Time riding within the lap, pauses excluded. */
  timerMs: number;
  /** The workout step the lap covered. */
  stepIndex: number | null;
}

export interface RideEvent {
  timeMs: number;
  /** Timer started (ride start, resume) or stopped (pause, end). */
  type: 'start' | 'stop';
}

export interface RideRecording {
  workoutName: string;
  startMs: number;
  endMs: number;
  /** Time riding, pauses excluded. */
  timerMs: number;
  samples: RideSample[];
  laps: RecordedLap[];
  events: RideEvent[];
}

export class RideRecorder {
  private startMs: number | undefined;
  private lastMs = 0;
  private lastState: PlayerState = 'idle';
  private timerMs = 0;
  private lastSampleSec = -Infinity;
  private readonly samples: RideSample[] = [];
  private readonly laps: RecordedLap[] = [];
  private readonly events: RideEvent[] = [];
  private lap: RecordedLap | undefined;
  private result: RideRecording | undefined;

  constructor(private readonly workoutName: string) {}

  /** Whether anything has been recorded (the ride has run). */
  get started(): boolean {
    return this.startMs !== undefined;
  }

  get finished(): boolean {
    return this.result !== undefined;
  }

  update(input: RecorderInput): void {
    if (this.result) return;
    const t = input.wallTimeMs;
    const { state } = input;

    if (this.startMs === undefined) {
      if (state !== 'running') return;
      this.startMs = t;
      this.events.push({ timeMs: t, type: 'start' });
      this.openLap(t, input.stepIndex);
    } else {
      this.advance(t);
      if (this.lastState === 'running' && state === 'paused') {
        this.events.push({ timeMs: t, type: 'stop' });
      } else if (this.lastState === 'paused' && state === 'running') {
        this.events.push({ timeMs: t, type: 'start' });
      }
      if (state === 'finished') {
        this.finish(t);
        return;
      }
      if (input.stepIndex !== null && input.stepIndex !== this.lap?.stepIndex) {
        this.closeLap(t);
        this.openLap(t, input.stepIndex);
      }
    }

    if (state === 'running') this.sample(t, input);
    this.lastState = state;
  }

  /**
   * End the recording at `wallTimeMs` (ride finished or ended early, app
   * closing). Safe to call more than once: later calls return the same result.
   * Returns `null` if the ride never ran.
   */
  finish(wallTimeMs: number): RideRecording | null {
    if (this.result) return this.result;
    if (this.startMs === undefined) return null;
    this.advance(wallTimeMs);
    this.closeLap(wallTimeMs);
    if (this.lastState === 'running') this.events.push({ timeMs: wallTimeMs, type: 'stop' });
    this.result = {
      workoutName: this.workoutName,
      startMs: this.startMs,
      endMs: wallTimeMs,
      timerMs: this.timerMs,
      samples: this.samples,
      laps: this.laps,
      events: this.events,
    };
    return this.result;
  }

  /** Count time since the last update as riding time if the ride was running. */
  private advance(t: number): void {
    const dt = Math.max(0, t - this.lastMs);
    if (this.lastState === 'running') {
      this.timerMs += dt;
      if (this.lap) this.lap.timerMs += dt;
    }
    this.lastMs = t;
  }

  private openLap(t: number, stepIndex: number | null): void {
    this.lastMs = t;
    this.lap = { startMs: t, endMs: t, timerMs: 0, stepIndex };
  }

  private closeLap(t: number): void {
    if (!this.lap) return;
    this.lap.endMs = t;
    this.laps.push(this.lap);
    this.lap = undefined;
  }

  /**
   * At most one sample per wall-clock second, from the first update in it that
   * has data. An update without power, cadence or HR (the trainer hasn't sent
   * anything yet) leaves the second open rather than recording an empty sample.
   */
  private sample(t: number, input: RecorderInput): void {
    const sec = Math.floor(t / 1000);
    if (sec <= this.lastSampleSec) return;
    const { data } = input;
    if (
      data?.powerW === undefined &&
      data?.cadenceRpm === undefined &&
      data?.heartRateBpm === undefined
    ) {
      return;
    }
    this.lastSampleSec = sec;
    const s: RideSample = { timeMs: sec * 1000 };
    if (data.powerW !== undefined) s.powerW = data.powerW;
    if (data.cadenceRpm !== undefined) s.cadenceRpm = data.cadenceRpm;
    if (data.heartRateBpm !== undefined) s.heartRateBpm = data.heartRateBpm;
    if (input.targetPowerW !== undefined) s.targetPowerW = input.targetPowerW;
    this.samples.push(s);
  }
}
