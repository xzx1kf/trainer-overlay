import {
  decodeFecMessage,
  encodeBasicResistance,
  encodeTargetPower,
  type DataLike,
} from '../protocols/fec';
import { Emitter, type Unsubscribe } from './emitter';
import {
  normalizeTargetWatts,
  type ConnectionState,
  type Trainer,
  type TrainerData,
} from './trainer';

/**
 * The Bluetooth side of an FE-C trainer: a thin adapter (Web Bluetooth in the
 * renderer, a fake in tests). Listeners stay registered across reconnects.
 */
export interface FecTransport {
  /** Name of the connected device, once known. */
  readonly deviceName: string | undefined;
  /** Choose a device (may show a picker) and connect to it. */
  connect(): Promise<void>;
  /** Connect again to the device chosen last time, without a picker. */
  reconnect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Write one ANT message to the FE-C send characteristic. */
  write(bytes: Uint8Array): Promise<void>;
  onNotification(listener: (data: DataLike) => void): Unsubscribe;
  /** The link dropped (not called for our own `disconnect()`). */
  onDisconnected(listener: () => void): Unsubscribe;
}

export interface FecTrainerOptions {
  /** Waits between reconnect attempts; the last one repeats. Default 1, 2, 5, 10 s. */
  reconnectDelaysMs?: readonly number[];
  /** Give up after this many failed attempts. Default 30 (about 5 minutes). */
  maxReconnectAttempts?: number;
  /** How long to wait for each "leave ERG" write when disconnecting. Default 1000 ms. */
  releaseTimeoutMs?: number;
  /**
   * Tries at the "leave ERG" write when disconnecting. Default 2: a GATT write
   * can fail for no stated reason on Windows (#43), and a second try usually
   * gets through. Worst case with the defaults stays inside the 3 s the app
   * allows for closing.
   */
  releaseAttempts?: number;
  /** Pause before trying the release again. Default 150 ms. */
  releaseRetryDelayMs?: number;
  now?: () => number;
  /** Where problems go (bad frames, rejected commands, reconnects). Default console.warn. */
  log?: (message: string) => void;
}

/** What to (re)send to put the trainer in the mode the app wants. */
type Command = { kind: 'erg'; watts: number } | { kind: 'release' };

/**
 * A {@link Trainer} speaking Tacx FE-C over any {@link FecTransport}.
 * Reconnects by itself after a dropout and re-sends the current target.
 */
export class FecTrainer implements Trainer {
  private currentState: ConnectionState = 'disconnected';
  private readonly data = new Emitter<TrainerData>();
  private readonly stateChanges = new Emitter<ConnectionState>();

  private readonly reconnectDelaysMs: readonly number[];
  private readonly maxReconnectAttempts: number;
  private readonly releaseTimeoutMs: number;
  private readonly releaseAttempts: number;
  private readonly releaseRetryDelayMs: number;
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  /** Last mode requested, re-sent after a reconnect. `undefined` = never set. */
  private command: Command | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectAttempt = 0;
  /** Bumped by disconnect() so stale reconnect attempts stop. */
  private session = 0;

  constructor(
    private readonly transport: FecTransport,
    options: FecTrainerOptions = {},
  ) {
    this.reconnectDelaysMs = options.reconnectDelaysMs ?? [1000, 2000, 5000, 10_000];
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? 30;
    this.releaseTimeoutMs = options.releaseTimeoutMs ?? 1000;
    this.releaseAttempts = Math.max(1, options.releaseAttempts ?? 2);
    this.releaseRetryDelayMs = options.releaseRetryDelayMs ?? 150;
    this.now = options.now ?? (() => performance.now());
    this.log = options.log ?? ((message) => console.warn(`[trainer] ${message}`));

    transport.onNotification((bytes) => this.handleNotification(bytes));
    transport.onDisconnected(() => this.handleDropout());
  }

  get name(): string {
    return this.transport.deviceName ?? 'FE-C trainer';
  }

  get state(): ConnectionState {
    return this.currentState;
  }

  async connect(): Promise<void> {
    if (this.currentState !== 'disconnected') return;
    const session = ++this.session;
    this.setState('connecting');
    try {
      await this.transport.connect();
    } catch (error) {
      if (session === this.session) this.setState('disconnected');
      throw error;
    }
    if (session === this.session) this.setState('connected');
  }

  /** Leave ERG (best effort), then close the link. Stops any reconnecting. */
  async disconnect(): Promise<void> {
    this.session++;
    this.clearReconnect();
    const wasConnected = this.currentState === 'connected';
    this.command = undefined;
    if (this.currentState !== 'disconnected') this.setState('disconnected');

    if (wasConnected) await this.release();
    try {
      await this.transport.disconnect();
    } catch (error) {
      this.log(`Disconnect failed: ${String(error)}`);
    }
  }

  /**
   * While reconnecting after a dropout, the target is remembered and sent as
   * soon as the link is back, so a short dropout doesn't fail the caller.
   */
  async setTargetPower(watts: number | null): Promise<void> {
    if (this.currentState === 'disconnected') {
      throw new Error('Cannot set target power: trainer is not connected');
    }
    const normalized = normalizeTargetWatts(watts);
    this.command = normalized === null ? { kind: 'release' } : { kind: 'erg', watts: normalized };
    if (this.currentState === 'connected') await this.send(this.command);
  }

  onData(listener: (data: TrainerData) => void): Unsubscribe {
    return this.data.on(listener);
  }

  onStateChange(listener: (state: ConnectionState) => void): Unsubscribe {
    return this.stateChanges.on(listener);
  }

  /** Take the trainer out of ERG (best effort, retried), before closing the link. */
  private async release(): Promise<void> {
    for (let attempt = 1; attempt <= this.releaseAttempts; attempt++) {
      try {
        await withTimeout(this.transport.write(encodeBasicResistance(0)), this.releaseTimeoutMs);
        if (attempt > 1) this.log(`Released ERG on attempt ${attempt}`);
        return;
      } catch (error) {
        if (attempt === this.releaseAttempts) {
          this.log(`Could not release ERG before disconnecting: ${String(error)}`);
          return;
        }
        this.log(`Releasing ERG failed (attempt ${attempt}), trying again: ${String(error)}`);
        await new Promise((resolve) => setTimeout(resolve, this.releaseRetryDelayMs));
      }
    }
  }

  private send(command: Command): Promise<void> {
    return this.transport.write(
      command.kind === 'erg' ? encodeTargetPower(command.watts) : encodeBasicResistance(0),
    );
  }

  private handleNotification(bytes: DataLike): void {
    const result = decodeFecMessage(bytes);
    if (!result.ok) {
      this.log(`Ignored FE-C notification: ${result.error.message}`);
      return;
    }
    const { page } = result;
    if (page.kind === 'specificTrainerData') {
      if (page.instantaneousPowerW === null) return;
      const sample: TrainerData = { timestamp: this.now(), powerW: page.instantaneousPowerW };
      if (page.cadenceRpm !== null) sample.cadenceRpm = page.cadenceRpm;
      this.data.emit(sample);
    } else if (
      page.kind === 'commandStatus' &&
      page.status !== 'pass' &&
      page.status !== 'uninitialized' &&
      page.status !== 'pending'
    ) {
      this.log(`Trainer reported "${page.status}" for command page ${page.lastCommandPage}`);
    }
  }

  private handleDropout(): void {
    if (this.currentState !== 'connected') return;
    this.log('Connection lost, reconnecting');
    this.setState('connecting');
    this.reconnectAttempt = 0;
    this.scheduleReconnect(this.session);
  }

  private scheduleReconnect(session: number): void {
    const delays = this.reconnectDelaysMs;
    const delay = delays[Math.min(this.reconnectAttempt, delays.length - 1)] ?? 1000;
    this.reconnectTimer = setTimeout(() => void this.attemptReconnect(session), delay);
  }

  private async attemptReconnect(session: number): Promise<void> {
    this.reconnectTimer = undefined;
    this.reconnectAttempt++;
    try {
      await this.transport.reconnect();
    } catch (error) {
      if (session !== this.session) return;
      if (this.reconnectAttempt >= this.maxReconnectAttempts) {
        this.log(`Giving up after ${this.reconnectAttempt} reconnect attempts: ${String(error)}`);
        this.setState('disconnected');
        return;
      }
      this.scheduleReconnect(session);
      return;
    }
    if (session !== this.session) return;

    this.setState('connected');
    if (this.command) {
      try {
        await this.send(this.command);
      } catch (error) {
        this.log(`Could not re-send the target after reconnecting: ${String(error)}`);
      }
    }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
  }

  private setState(state: ConnectionState): void {
    this.currentState = state;
    this.stateChanges.emit(state);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
