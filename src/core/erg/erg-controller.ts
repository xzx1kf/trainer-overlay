/**
 * ERG controller: keeps a {@link Trainer} at the target of a running
 * {@link WorkoutPlayer}. It turns the player's target changes into
 * `setTargetPower` calls:
 *
 * - power step / ramp → `round(ftp × fraction)` W, sent only when the watt
 *   value changes (the player emits ramp updates at most ~1 Hz)
 * - heart-rate and free-ride steps → ERG released (ERG for HR comes later)
 * - paused → a low ERG target (default 50 % FTP) or left as it was
 * - finished → ERG released
 *
 * Commands go out one at a time; if targets change while one is in flight,
 * only the newest is sent next. After the trainer (re)connects the current
 * target is sent again.
 */
import type { PlayerState, TargetChange, WorkoutPlayer } from '../player/player';
import { Emitter, type Unsubscribe } from '../trainer/emitter';
import type { Trainer } from '../trainer/trainer';
import { toWatts } from '../workout/timeline';
import type { InstantTarget } from '../workout/types';

/** What the controller is doing, for the UI. */
export type ErgMode =
  /** No workout running: the controller sends nothing. */
  | { kind: 'idle' }
  /** Holding the workout's power target. */
  | { kind: 'erg'; watts: number }
  /** Paused: holding `watts`, or `null` when the trainer is left as it was. */
  | { kind: 'paused'; watts: number | null }
  /** ERG released: the rider sets the power. */
  | { kind: 'released'; reason: 'free' | 'heartRate' | 'finished' };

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
}

/** A trainer command: watts, or `null` to release ERG. */
type Command = number | null;

export class ErgController {
  private readonly player: WorkoutPlayer;
  private readonly trainer: Trainer;
  private readonly pauseFtpFraction: number | null;
  private ftp: number;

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
        if (target.kind === 'power') return { kind: 'erg', watts: toWatts(target, this.ftp)! };
        return { kind: 'released', reason: target.kind };
    }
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

function sameMode(a: ErgMode, b: ErgMode): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
