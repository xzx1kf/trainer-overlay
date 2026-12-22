/**
 * ERG controller: keeps a {@link Trainer} at the target of a running
 * {@link WorkoutPlayer}. It turns the player's target changes into
 * `setTargetPower` calls:
 *
 * - power step / ramp → `round(ftp × fraction × intensity)` W, sent only when
 *   the watt value changes (the player emits ramp updates at most ~1 Hz).
 *   `intensity` is the rider's in-ride adjustment (#70), 1 = as planned.
 * - heart-rate step → heart-rate ERG (#47): a {@link HeartRateController}
 *   picks the watts to hold heart rate at the target, from the heart rate fed
 *   in with {@link ErgController.updateHeartRate}. A repeat of the last
 *   heart-rate step (same target) starts at the power that one ended at.
 * - free-ride step → ERG released
 * - paused → a low ERG target (default 50 % FTP) or left as it was
 * - finished → ERG released
 *
 * Commands go out one at a time; if targets change while one is in flight,
 * only the newest is sent next. After the trainer (re)connects the current
 * target is sent again.
 */
import type { PlayerState, TargetChange, WorkoutPlayer } from '../player/player';
import { HEART_RATE_MAX_AGE_MS } from '../sensors/live-data';
import { Emitter, type Unsubscribe } from '../trainer/emitter';
import type { Trainer } from '../trainer/trainer';
import { toWatts } from '../workout/timeline';
import type { HeartRateTarget, InstantTarget } from '../workout/types';
import { HeartRateController, type HeartRateControlStatus } from './heart-rate-controller';

/** What the controller is doing, for the UI. */
export type ErgMode =
  /** No workout running: the controller sends nothing. */
  | { kind: 'idle' }
  /** Holding the workout's power target. */
  | { kind: 'erg'; watts: number }
  /**
   * Heart-rate ERG: holding `watts`, chosen to bring heart rate to
   * `targetBpm`. `status` says whether heart rate is missing (power held) or
   * well above the target (power dropping fast).
   */
  | { kind: 'heartRate'; targetBpm: number; watts: number; status: HeartRateControlStatus }
  /** Paused: holding `watts`, or `null` when the trainer is left as it was. */
  | { kind: 'paused'; watts: number | null }
  /** ERG released: the rider sets the power. */
  | { kind: 'released'; reason: 'free' | 'finished' };

/** How heart-rate ERG works out its targets and limits. */
export interface HeartRateErgSettings {
  /** Lactate threshold heart rate, bpm: resolves % LTHR targets. */
  lthr: number;
  /** Lowest power, as a fraction of FTP. */
  minFtpFraction: number;
  /** Highest power, as a fraction of FTP. */
  maxFtpFraction: number;
}

export const DEFAULT_HEART_RATE_ERG: HeartRateErgSettings = {
  lthr: 160,
  minFtpFraction: 0.4,
  maxFtpFraction: 0.85,
};

/** Lowest in-ride intensity (#70), as a multiplier of the workout's power targets. */
export const INTENSITY_MIN = 0.5;
/** Highest in-ride intensity. */
export const INTENSITY_MAX = 1.5;
/** One click of the intensity controls: 1 %. */
export const INTENSITY_STEP = 0.01;

/**
 * `intensity` clamped to {@link INTENSITY_MIN}–{@link INTENSITY_MAX} and
 * rounded to whole percent, so repeated ±1 % steps don't drift.
 */
export function clampIntensity(intensity: number): number {
  if (!Number.isFinite(intensity)) {
    throw new RangeError(`Intensity must be a finite number, got ${intensity}`);
  }
  const percent = Math.round(intensity * 100);
  return Math.min(INTENSITY_MAX * 100, Math.max(INTENSITY_MIN * 100, percent)) / 100;
}

/** Heart-rate ERG re-evaluates the power at most this often. */
const HEART_RATE_STEP_MS = 1000;

export interface ErgControllerOptions {
  player: WorkoutPlayer;
  trainer: Trainer;
  /** FTP in watts. Change it later with {@link ErgController.setFtp}. */
  ftp: number;
  /**
   * What to hold while paused, as a fraction of FTP; `null` leaves the
   * trainer at the step's target. Default 0.5.
   */
  pauseFtpFraction?: number | null;
  /** Heart-rate ERG settings. Change later with {@link ErgController.setHeartRateSettings}. */
  heartRate?: HeartRateErgSettings;
  /** Monotonic clock in ms, for heart-rate ERG. Default `performance.now()`. */
  now?: () => number;
}

/** A trainer command: watts, or `null` to release ERG. */
type Command = number | null;

export class ErgController {
  private readonly player: WorkoutPlayer;
  private readonly trainer: Trainer;
  private readonly pauseFtpFraction: number | null;
  private readonly now: () => number;
  private ftp: number;
  private hrSettings: HeartRateErgSettings;
  /** In-ride intensity (#70): multiplies power targets. 1 = as planned. */
  private _intensity = 1;

  /** Latest heart rate fed in, and when; `null` bpm = none. */
  private heartRate: { bpm: number | null; atMs: number } = { bpm: null, atMs: -Infinity };
  /** Present while a heart-rate step is under way (running or paused). */
  private hrControl: HeartRateController | undefined;
  private lastHrStepMs = -Infinity;
  /** The target the current heart-rate step is steering to. */
  private hrTargetBpm: number | undefined;
  /** The last workout power held, to start heart-rate ERG from. */
  private lastErgWatts: number | undefined;
  /** Where the last heart-rate step ended, to start the next one at the same target from. */
  private lastHrStep: { targetBpm: number; watts: number } | undefined;

  private _mode: ErgMode = { kind: 'idle' };
  /** Last known player state and target, to recompute when FTP changes. */
  private playerState: PlayerState;
  private playerTarget: InstantTarget | null;

  /** What the trainer should be told; `undefined` = nothing to send. */
  private desired: Command | undefined;
  /** What the trainer last accepted; `undefined` = unknown. */
  private sent: Command | undefined;
  private sending = false;

  private readonly modeEvents = new Emitter<ErgMode>();
  private readonly errorEvents = new Emitter<Error>();
  private readonly subscriptions: Unsubscribe[];

  constructor(options: ErgControllerOptions) {
    this.player = options.player;
    this.trainer = options.trainer;
    this.ftp = checkFtp(options.ftp);
    const pause = options.pauseFtpFraction === undefined ? 0.5 : options.pauseFtpFraction;
    if (pause !== null && !(Number.isFinite(pause) && pause >= 0)) {
      throw new RangeError(`pauseFtpFraction must be >= 0 or null, got ${pause}`);
    }
    this.pauseFtpFraction = pause;
    this.hrSettings = checkHeartRateSettings(options.heartRate ?? DEFAULT_HEART_RATE_ERG);
    this.now = options.now ?? (() => performance.now());

    // Pick up a player that is already under way.
    const snapshot = this.player.snapshot();
    this.playerState = snapshot.state;
    this.playerTarget = snapshot.target;

    this.subscriptions = [
      this.player.onTargetChange((change) => this.onTarget(change)),
      this.trainer.onStateChange((state) => {
        // Unknown what a (re)connected trainer is holding: send again.
        this.sent = undefined;
        if (state === 'connected') void this.flush();
      }),
    ];
    this.update();
  }

  get mode(): ErgMode {
    return this._mode;
  }

  /** Use a new FTP; the current target is re-sent if its watts change. */
  setFtp(ftp: number): void {
    this.ftp = checkFtp(ftp);
    this.update();
  }

  /**
   * The in-ride intensity (#70): power steps and ramps are held at this
   * multiple of the workout's target. Heart-rate steps, free ride and the
   * pause power are not affected.
   */
  get intensity(): number {
    return this._intensity;
  }

  /**
   * Set the intensity (1 = as planned), clamped to 50–150 % and rounded to
   * whole percent. The current power target is re-sent straight away.
   * Returns the intensity now in use.
   */
  setIntensity(intensity: number): number {
    const next = clampIntensity(intensity);
    if (next !== this._intensity) {
      this._intensity = next;
      this.update();
    }
    return next;
  }

  /** Change the intensity by `steps` × 1 % (negative to ease off). Returns the new intensity. */
  adjustIntensity(steps: number): number {
    return this.setIntensity(this._intensity + steps * INTENSITY_STEP);
  }

  /** Use new heart-rate ERG settings; the power range applies at once. */
  setHeartRateSettings(settings: HeartRateErgSettings): void {
    this.hrSettings = checkHeartRateSettings(settings);
    this.update();
  }

  /**
   * The rider's current heart rate, or `null` when there is none (no strap,
   * no contact). Call it with every reading, or at least every second: in a
   * heart-rate step it moves the power, and a reading older than 5 s counts
   * as none.
   */
  updateHeartRate(bpm: number | null): void {
    const now = this.now();
    this.heartRate = { bpm, atMs: now };
    if (
      this.hrControl &&
      this._mode.kind === 'heartRate' &&
      now - this.lastHrStepMs >= HEART_RATE_STEP_MS
    ) {
      this.update();
    }
  }

  onModeChange(listener: (mode: ErgMode) => void): Unsubscribe {
    return this.modeEvents.on(listener);
  }

  /** A command the trainer rejected. The next target change tries again. */
  onError(listener: (error: Error) => void): Unsubscribe {
    return this.errorEvents.on(listener);
  }

  /** Stop following the player. Sends nothing; the trainer keeps its last target. */
  dispose(): void {
    for (const off of this.subscriptions) off();
    this.modeEvents.clear();
    this.errorEvents.clear();
    this.desired = undefined;
  }

  private onTarget(change: TargetChange): void {
    this.playerState = change.state;
    // The paused event carries no target; keep the step's for "leave as is".
    if (change.state !== 'paused') this.playerTarget = change.target;
    else this.playerTarget = this.player.snapshot().target;
    this.update();
  }

  /** Work out the mode and command from the player, then send if needed. */
  private update(): void {
    this.syncHeartRateControl();
    const mode = this.modeFor(this.playerState, this.playerTarget);
    if (!sameMode(mode, this._mode)) {
      this._mode = mode;
      this.modeEvents.emit(mode);
    }
    switch (mode.kind) {
      case 'idle':
        this.desired = undefined;
        break;
      case 'erg':
        this.desired = mode.watts;
        this.lastErgWatts = mode.watts;
        break;
      case 'heartRate':
        this.desired = mode.watts;
        break;
      case 'paused':
        // Leave as is: keep whatever was last asked for.
        if (mode.watts !== null) this.desired = mode.watts;
        break;
      case 'released':
        this.desired = null;
        break;
    }
    void this.flush();
  }

  private modeFor(state: PlayerState, target: InstantTarget | null): ErgMode {
    switch (state) {
      case 'idle':
        return { kind: 'idle' };
      case 'finished':
        return { kind: 'released', reason: 'finished' };
      case 'paused': {
        if (this.pauseFtpFraction === null) return { kind: 'paused', watts: null };
        const watts = toWatts({ kind: 'power', ftpFraction: this.pauseFtpFraction }, this.ftp)!;
        return { kind: 'paused', watts };
      }
      case 'running':
        if (!target) return { kind: 'idle' };
        if (target.kind === 'power') {
          const ftpFraction = target.ftpFraction * this._intensity;
          return { kind: 'erg', watts: toWatts({ kind: 'power', ftpFraction }, this.ftp)! };
        }
        if (target.kind === 'heartRate' && this.hrControl) {
          return {
            kind: 'heartRate',
            targetBpm: this.targetBpm(target),
            watts: this.hrControl.watts,
            status: this.hrControl.status,
          };
        }
        return { kind: 'released', reason: 'free' };
    }
  }

  /**
   * Start, step, pause or end heart-rate control to match the player. Steps
   * at most once a second while a heart-rate step runs.
   */
  private syncHeartRateControl(): void {
    const target = this.playerTarget?.kind === 'heartRate' ? this.playerTarget : null;
    if (!target || (this.playerState !== 'running' && this.playerState !== 'paused')) {
      if (this.hrControl && this.hrTargetBpm !== undefined) {
        this.lastHrStep = { targetBpm: this.hrTargetBpm, watts: this.hrControl.watts };
      }
      this.hrControl = undefined;
      this.hrTargetBpm = undefined;
      return;
    }
    const targetBpm = this.targetBpm(target);
    const min = this.hrSettings.minFtpFraction * this.ftp;
    const max = this.hrSettings.maxFtpFraction * this.ftp;
    if (!this.hrControl) {
      // Warm start: a repeat of the last heart-rate step (same target, e.g.
      // the next rep after a recovery) starts where that one ended, so heart
      // rate gets back to the target sooner. Otherwise carry on from the
      // power just ridden; else the bottom of the range. Clamped either way.
      const warm = this.lastHrStep?.targetBpm === targetBpm ? this.lastHrStep.watts : undefined;
      this.hrControl = new HeartRateController({
        minWatts: min,
        maxWatts: max,
        initialWatts: warm ?? this.lastErgWatts ?? min,
      });
      this.lastHrStepMs = -Infinity;
    } else {
      this.hrControl.setRange(min, max);
    }
    this.hrTargetBpm = targetBpm;
    if (this.playerState === 'paused') {
      // Time paused is not time to move the power.
      this.hrControl.suspend();
      this.lastHrStepMs = -Infinity;
      return;
    }
    const now = this.now();
    if (now - this.lastHrStepMs < HEART_RATE_STEP_MS) return;
    this.lastHrStepMs = now;
    const fresh = now - this.heartRate.atMs <= HEART_RATE_MAX_AGE_MS;
    this.hrControl.update({
      timeSec: now / 1000,
      heartRateBpm: fresh ? this.heartRate.bpm : null,
      targetBpm,
    });
  }

  private targetBpm(target: HeartRateTarget): number {
    return 'bpm' in target ? target.bpm : Math.round(target.lthrFraction * this.hrSettings.lthr);
  }

  /** Send `desired` until the trainer holds it. One command in flight at a time. */
  private async flush(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      while (
        this.trainer.state === 'connected' &&
        this.desired !== undefined &&
        this.desired !== this.sent
      ) {
        const command = this.desired;
        try {
          await this.trainer.setTargetPower(command);
          this.sent = command;
        } catch (e) {
          this.sent = undefined;
          this.errorEvents.emit(e instanceof Error ? e : new Error(String(e)));
          return; // don't spin on a failing trainer; the next change retries
        }
      }
    } finally {
      this.sending = false;
    }
  }
}

function checkFtp(ftp: number): number {
  if (!(Number.isFinite(ftp) && ftp > 0)) {
    throw new RangeError(`FTP must be a positive number of watts, got ${ftp}`);
  }
  return ftp;
}

function checkHeartRateSettings(settings: HeartRateErgSettings): HeartRateErgSettings {
  const { lthr, minFtpFraction: min, maxFtpFraction: max } = settings;
  if (!(Number.isFinite(lthr) && lthr > 0)) {
    throw new RangeError(`LTHR must be a positive number of bpm, got ${lthr}`);
  }
  if (!(Number.isFinite(min) && Number.isFinite(max) && min >= 0 && min < max)) {
    throw new RangeError(`Heart-rate ERG range must satisfy 0 <= min < max, got ${min}–${max}`);
  }
  return { ...settings };
}

function sameMode(a: ErgMode, b: ErgMode): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
