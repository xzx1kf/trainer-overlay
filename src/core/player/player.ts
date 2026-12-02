/**
 * Workout player: a state machine that walks a {@link Workout} against a clock.
 *
 *   idle --start--> running <--pause/resume--> paused
 *                      \________________________/
 *                                  |  end of last step, or skip past it
 *                                  v
 *                              finished
 *
 * The player has no timers of its own. Whoever drives it (the UI, the ERG
 * controller) calls {@link WorkoutPlayer.tick} a few times a second; reads via
 * {@link WorkoutPlayer.snapshot} are always exact for the current clock time.
 * This keeps it pure and lets tests drive it with a fake clock.
 */
import { Emitter, type Unsubscribe } from '../trainer/emitter';
import { stepAt, totalDuration } from '../workout/timeline';
import type { InstantTarget, Step, Workout } from '../workout/types';

export type PlayerState = 'idle' | 'running' | 'paused' | 'finished';

export interface PlayerSnapshot {
  state: PlayerState;
  /** Seconds ridden: running time only, pauses excluded. */
  elapsedSec: number;
  /**
   * Position in the workout timeline in seconds. Differs from `elapsedSec`
   * once steps have been skipped or repeated.
   */
  positionSec: number;
  /** Total workout length in seconds. */
  totalSec: number;
  /** Index into `workout.steps`; `null` when idle or finished. */
  stepIndex: number | null;
  step: Step | null;
  /** Seconds into the current step (the "lap"). 0 when there is no step. */
  lapElapsedSec: number;
  /** Seconds left in the current step. 0 when there is no step. */
  lapRemainingSec: number;
  /**
   * The workout's target right now, ramps interpolated. Reported while paused
   * too (the step's target is still known); `null` when idle or finished.
   */
  target: InstantTarget | null;
}

export interface TargetChange {
  /**
   * What the trainer should hold: the current target while running, `null`
   * while idle, paused or finished. The ERG controller decides what `null`
   * means for the trainer (#12).
   */
  target: InstantTarget | null;
  state: PlayerState;
  stepIndex: number | null;
  reason: 'start' | 'step' | 'ramp' | 'pause' | 'resume' | 'finish';
}

export interface PlayerClock {
  /** Monotonic milliseconds, e.g. `performance.now()`. */
  now(): number;
}

export interface WorkoutPlayerOptions {
  clock?: PlayerClock;
  /**
   * During a ramp, emit a `ramp` target change at most this often (seconds of
   * workout time). Default 1.
   */
  rampUpdateIntervalSec?: number;
}

const defaultClock: PlayerClock = { now: () => performance.now() };

export class WorkoutPlayer {
  readonly workout: Workout;
  private readonly clock: PlayerClock;
  private readonly rampIntervalSec: number;
  /** Start offset of each step in seconds. */
  private readonly starts: number[];
  private readonly totalSec: number;

  private _state: PlayerState = 'idle';
  /** Workout position and ridden time at the last start/resume/seek. */
  private basePositionSec = 0;
  private baseElapsedSec = 0;
  /** Clock time (ms) of the last start/resume/seek while running. */
  private runningSinceMs = 0;

  /** Last values emitted, to detect changes in tick(). */
  private lastStepIndex: number | null = null;
  private lastRampSlot: number | null = null;

  private readonly stateEvents = new Emitter<PlayerState>();
  private readonly stepEvents = new Emitter<PlayerSnapshot>();
  private readonly targetEvents = new Emitter<TargetChange>();

  constructor(workout: Workout, options: WorkoutPlayerOptions = {}) {
    const interval = options.rampUpdateIntervalSec ?? 1;
    if (!(Number.isFinite(interval) && interval > 0)) {
      throw new RangeError(`rampUpdateIntervalSec must be > 0, got ${interval}`);
    }
    this.workout = workout;
    this.clock = options.clock ?? defaultClock;
    this.rampIntervalSec = interval;

    let start = 0;
    this.starts = workout.steps.map((step) => {
      const at = start;
      start += step.durationSec;
      return at;
    });
    this.totalSec = totalDuration(workout);
  }

  get state(): PlayerState {
    return this._state;
  }

  // --- controls -------------------------------------------------------------

  /** idle → running. An empty workout finishes straight away. */
  start(): void {
    this.expect('start', 'idle');
    this.basePositionSec = 0;
    this.baseElapsedSec = 0;
    this.runningSinceMs = this.clock.now();
    this.setState('running');
    if (!this.finishIfDone()) this.announceStep('start');
  }

  /** running → paused. The clock stops; position and elapsed are frozen. */
  pause(): void {
    this.expect('pause', 'running');
    // Settle anything the clock already passed (a step edge, the finish).
    if (this.finishIfDone()) return;
    this.announceStepIfChanged();
    this.freeze();
    this.setState('paused');
    this.emitTarget('pause');
  }

  /** paused → running. */
  resume(): void {
    this.expect('resume', 'paused');
    this.runningSinceMs = this.clock.now();
    this.setState('running');
    this.emitTarget('resume');
  }

  /**
   * Jump to the start of the next step. Skipping the last step finishes the
   * workout. Works while running or paused (and stays paused).
   */
  skipForward(): void {
    this.expectActive('skipForward');
    const index = this.currentIndex();
    if (index === null) return; // finishIfDone() already ran
    this.seek(this.starts[index]! + this.workout.steps[index]!.durationSec);
  }

  /**
   * Jump to the start of the previous step (zero-length steps are passed
   * over). On the first step, restart it. Works while running or paused.
   */
  skipBack(): void {
    this.expectActive('skipBack');
    const index = this.currentIndex();
    if (index === null) return;
    let previous = index - 1;
    while (previous >= 0 && this.workout.steps[previous]!.durationSec <= 0) previous--;
    this.seek(previous >= 0 ? this.starts[previous]! : this.starts[index]!);
  }

  /**
   * Bring events up to date with the clock: step changes, ramp progress and
   * the finish. Call it regularly (e.g. every 250 ms) while running; it does
   * nothing in other states.
   */
  tick(): void {
    if (this._state !== 'running') return;
    if (this.finishIfDone()) return;
    if (this.announceStepIfChanged()) return;

    const position = this.position();
    const current = stepAt(this.workout, position);
    if (current?.step.target.kind === 'powerRamp') {
      const slot = Math.floor(current.stepElapsed / this.rampIntervalSec);
      if (slot !== this.lastRampSlot) {
        this.lastRampSlot = slot;
        this.emitTarget('ramp');
      }
    }
  }

  // --- reads ----------------------------------------------------------------

  snapshot(): PlayerSnapshot {
    const active = this._state === 'running' || this._state === 'paused';
    const positionSec = this._state === 'idle' ? 0 : Math.min(this.position(), this.totalSec);
    const current = active ? stepAt(this.workout, positionSec) : undefined;
    return {
      state: this._state,
      elapsedSec: this.elapsed(),
      positionSec,
      totalSec: this.totalSec,
      stepIndex: current?.index ?? null,
      step: current?.step ?? null,
      lapElapsedSec: current?.stepElapsed ?? 0,
      lapRemainingSec: current?.stepRemaining ?? 0,
      target: current ? resolve(current.step, current.stepElapsed) : null,
    };
  }

  // --- events ---------------------------------------------------------------

  onStateChange(listener: (state: PlayerState) => void): Unsubscribe {
    return this.stateEvents.on(listener);
  }

  /** A new step became current (including the first one on start). */
  onStepChange(listener: (snapshot: PlayerSnapshot) => void): Unsubscribe {
    return this.stepEvents.on(listener);
  }

  /** What the trainer should hold changed. Used by the ERG controller. */
  onTargetChange(listener: (change: TargetChange) => void): Unsubscribe {
    return this.targetEvents.on(listener);
  }

  // --- internals ------------------------------------------------------------

  private position(): number {
    if (this._state !== 'running') return this.basePositionSec;
    return this.basePositionSec + (this.clock.now() - this.runningSinceMs) / 1000;
  }

  private elapsed(): number {
    if (this._state !== 'running') return this.baseElapsedSec;
    return this.baseElapsedSec + (this.clock.now() - this.runningSinceMs) / 1000;
  }

  /** Fold the running time into the base values. */
  private freeze(): void {
    this.basePositionSec = this.position();
    this.baseElapsedSec = this.elapsed();
    this.runningSinceMs = this.clock.now();
  }

  private seek(positionSec: number): void {
    this.freeze();
    this.basePositionSec = positionSec;
    if (this.finishIfDone()) return;
    // Seeking to the start of the current step still counts as a new lap.
    this.lastStepIndex = null;
    this.announceStep('step');
  }

  private currentIndex(): number | null {
    if (this.finishIfDone()) return null;
    return stepAt(this.workout, this.position())?.index ?? null;
  }

  /** Finish if the position has reached the end. Returns true if finished. */
  private finishIfDone(): boolean {
    if (this._state === 'finished') return true;
    if (this.position() < this.totalSec) return false;

    // Ridden time stops at the moment the workout ended, not at this call.
    const overrunSec = this._state === 'running' ? this.position() - this.totalSec : 0;
    this.freeze();
    this.baseElapsedSec = Math.max(0, this.baseElapsedSec - overrunSec);
    this.basePositionSec = this.totalSec;
    this.lastStepIndex = null;
    this.lastRampSlot = null;
    this.setState('finished');
    this.emitTarget('finish');
    return true;
  }

  private announceStepIfChanged(): boolean {
    const index = stepAt(this.workout, this.position())?.index ?? null;
    if (index === this.lastStepIndex) return false;
    this.announceStep('step');
    return true;
  }

  private announceStep(reason: 'start' | 'step'): void {
    const snapshot = this.snapshot();
    this.lastStepIndex = snapshot.stepIndex;
    this.lastRampSlot =
      snapshot.step?.target.kind === 'powerRamp'
        ? Math.floor(snapshot.lapElapsedSec / this.rampIntervalSec)
        : null;
    this.stepEvents.emit(snapshot);
    this.emitTarget(reason, snapshot);
  }

  private emitTarget(reason: TargetChange['reason'], snapshot = this.snapshot()): void {
    this.targetEvents.emit({
      target: snapshot.state === 'running' ? snapshot.target : null,
      state: snapshot.state,
      stepIndex: snapshot.stepIndex,
      reason,
    });
  }

  private setState(state: PlayerState): void {
    if (state === this._state) return;
    this._state = state;
    this.stateEvents.emit(state);
  }

  private expect(action: string, state: PlayerState): void {
    if (this._state !== state) {
      throw new Error(`Cannot ${action} while ${this._state}`);
    }
  }

  private expectActive(action: string): void {
    if (this._state !== 'running' && this._state !== 'paused') {
      throw new Error(`Cannot ${action} while ${this._state}`);
    }
  }
}

/** A step's target at `stepElapsed` seconds in, ramps interpolated. */
function resolve(step: Step, stepElapsed: number): InstantTarget {
  const { target } = step;
  if (target.kind !== 'powerRamp') return target;
  const progress = step.durationSec > 0 ? stepElapsed / step.durationSec : 0;
  return { kind: 'power', ftpFraction: target.from + (target.to - target.from) * progress };
}
