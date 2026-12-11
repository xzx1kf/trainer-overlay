import { SimulatedHeart } from '../erg/simulated-heart';
import { Emitter, type Unsubscribe } from './emitter';
import {
  normalizeTargetWatts,
  type ConnectionState,
  type Trainer,
  type TrainerData,
} from './trainer';

export interface SimulatedTrainerOptions {
  /** Time between samples. Default 500 ms (2 Hz); the Neo 2 sends ~4 Hz. */
  intervalMs?: number;
  /** How long `connect()` takes. Default 300 ms. */
  connectDelayMs?: number;
  /** Cadence reported, or `null` for none. 0 means not pedalling: power drops to 0. Default 90. */
  cadenceRpm?: number | null;
  /**
   * Heart rate reported: bpm, `null` for none, or `'simulated'` for a
   * simulated heart that follows the power (for trying heart-rate ERG).
   * Default `null` (the Neo 2 has no HR).
   */
  heartRateBpm?: SimulatedHeartRate;
  /** Power the "rider" holds when ERG is released. Default 150 W. */
  freeRidePowerW?: number;
  /** Time constant for power to move toward the target. Default 1500 ms. */
  responseTimeMs?: number;
  /** Maximum noise added to each power sample, in watts. Default 5. */
  noiseW?: number;
  /** Random source in [0, 1). Inject for deterministic tests. */
  random?: () => number;
  /** Monotonic clock in ms. Default `performance.now()`. */
  now?: () => number;
}

/** A fixed heart rate, none, or one that follows the power. */
export type SimulatedHeartRate = number | null | 'simulated';

/**
 * A trainer that needs no hardware: power moves toward the target with a
 * first-order lag plus noise, at a fixed sample rate.
 */
export class SimulatedTrainer implements Trainer {
  readonly name = 'Simulated trainer';

  private currentState: ConnectionState = 'disconnected';
  private readonly data = new Emitter<TrainerData>();
  private readonly stateChanges = new Emitter<ConnectionState>();

  private readonly intervalMs: number;
  private readonly connectDelayMs: number;
  private readonly freeRidePowerW: number;
  private readonly responseTimeMs: number;
  private readonly noiseW: number;
  private readonly random: () => number;
  private readonly now: () => number;

  private cadenceRpm: number | null;
  private heartRateBpm: SimulatedHeartRate;
  private heart: SimulatedHeart | undefined;
  private targetW: number | null = null;
  /** Noise-free power the model is producing. */
  private modelPowerW = 0;

  private tickTimer: ReturnType<typeof setInterval> | undefined;
  private connectTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingConnect: Promise<void> | undefined;
  private abortConnect: ((reason: Error) => void) | undefined;

  constructor(options: SimulatedTrainerOptions = {}) {
    this.intervalMs = options.intervalMs ?? 500;
    this.connectDelayMs = options.connectDelayMs ?? 300;
    this.cadenceRpm = options.cadenceRpm === undefined ? 90 : options.cadenceRpm;
    this.heartRateBpm = null;
    this.setHeartRate(options.heartRateBpm ?? null);
    this.freeRidePowerW = options.freeRidePowerW ?? 150;
    this.responseTimeMs = options.responseTimeMs ?? 1500;
    this.noiseW = options.noiseW ?? 5;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? (() => performance.now());
    if (!(this.intervalMs > 0)) throw new RangeError('intervalMs must be > 0');
  }

  get state(): ConnectionState {
    return this.currentState;
  }

  connect(): Promise<void> {
    if (this.currentState === 'connected') return Promise.resolve();
    if (this.pendingConnect) return this.pendingConnect;

    this.setState('connecting');
    this.pendingConnect = new Promise<void>((resolve, reject) => {
      this.abortConnect = reject;
      this.connectTimer = setTimeout(() => {
        this.connectTimer = undefined;
        this.pendingConnect = undefined;
        this.abortConnect = undefined;
        this.modelPowerW = 0;
        this.setState('connected');
        this.tickTimer = setInterval(() => this.tick(), this.intervalMs);
        resolve();
      }, this.connectDelayMs);
    });
    return this.pendingConnect;
  }

  disconnect(): Promise<void> {
    if (this.connectTimer !== undefined) clearTimeout(this.connectTimer);
    if (this.tickTimer !== undefined) clearInterval(this.tickTimer);
    this.connectTimer = undefined;
    this.tickTimer = undefined;
    // A connect() still in progress fails rather than hanging.
    this.abortConnect?.(new Error('Disconnected before the connection completed'));
    this.abortConnect = undefined;
    this.pendingConnect = undefined;
    this.targetW = null;
    if (this.currentState !== 'disconnected') this.setState('disconnected');
    return Promise.resolve();
  }

  setTargetPower(watts: number | null): Promise<void> {
    if (this.currentState !== 'connected') {
      return Promise.reject(new Error('Cannot set target power: trainer is not connected'));
    }
    try {
      this.targetW = normalizeTargetWatts(watts);
    } catch (error) {
      return Promise.reject(error as Error);
    }
    return Promise.resolve();
  }

  /** Change the simulated cadence (`null` = no cadence sensor, 0 = stopped). */
  setCadence(rpm: number | null): void {
    this.cadenceRpm = rpm;
  }

  /** Change the simulated heart rate (`null` = no HR, `'simulated'` = follows the power). */
  setHeartRate(bpm: SimulatedHeartRate): void {
    if (bpm === 'simulated') {
      // Start from a fixed rate if there was one, so switching over doesn't jump.
      if (this.heartRateBpm !== 'simulated') {
        this.heart = new SimulatedHeart(
          typeof this.heartRateBpm === 'number' ? { initialBpm: this.heartRateBpm } : {},
        );
      }
    } else {
      this.heart = undefined;
    }
    this.heartRateBpm = bpm;
  }

  onData(listener: (data: TrainerData) => void): Unsubscribe {
    return this.data.on(listener);
  }

  onStateChange(listener: (state: ConnectionState) => void): Unsubscribe {
    return this.stateChanges.on(listener);
  }

  private tick(): void {
    const pedalling = this.cadenceRpm !== 0;
    const goal = pedalling ? (this.targetW ?? this.freeRidePowerW) : 0;
    const step = 1 - Math.exp(-this.intervalMs / this.responseTimeMs);
    this.modelPowerW += (goal - this.modelPowerW) * step;

    const noise = pedalling ? (this.random() * 2 - 1) * this.noiseW : 0;
    const sample: TrainerData = {
      timestamp: this.now(),
      powerW: Math.max(0, Math.round(this.modelPowerW + noise)),
    };
    if (this.cadenceRpm !== null) sample.cadenceRpm = this.cadenceRpm;
    if (this.heart) {
      sample.heartRateBpm = Math.round(this.heart.step(this.modelPowerW, this.intervalMs / 1000));
    } else if (this.heartRateBpm !== null && this.heartRateBpm !== 'simulated') {
      sample.heartRateBpm = this.heartRateBpm;
    }
    this.data.emit(sample);
  }

  private setState(state: ConnectionState): void {
    this.currentState = state;
    this.stateChanges.emit(state);
  }
}
