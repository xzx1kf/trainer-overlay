import { decodeHeartRateMeasurement } from '../protocols/hr/heart-rate-measurement';
import type { DataLike } from '../protocols/fec/frame';
import { Emitter, type Unsubscribe } from '../trainer/emitter';
import type { ConnectionState } from '../trainer/trainer';

/**
 * The Bluetooth side of a heart-rate strap: a thin adapter (Web Bluetooth in
 * the renderer, a fake in tests). Listeners stay registered across reconnects.
 */
export interface HeartRateTransport {
  readonly deviceName: string | undefined;
  /** Choose a device (may show a picker) and connect, with notifications on. */
  connect(): Promise<void>;
  /** Connect again to the device chosen last time, without a picker. */
  reconnect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Heart Rate Measurement notifications. */
  onNotification(listener: (data: DataLike) => void): Unsubscribe;
  /** The link dropped (not called for our own `disconnect()`). */
  onDisconnected(listener: () => void): Unsubscribe;
}

export interface HeartRateReading {
  /** Milliseconds on a monotonic clock (`performance.now()` time base). */
  timestamp: number;
  /** Beats per minute, or `null` when the strap has no skin contact. */
  bpm: number | null;
}

export interface HeartRateMonitorOptions {
  /** Waits between reconnect attempts; the last one repeats. Default 1, 2, 5, 10 s. */
  reconnectDelaysMs?: readonly number[];
  /** Give up after this many failed attempts. Default 30 (about 5 minutes). */
  maxReconnectAttempts?: number;
  now?: () => number;
  log?: (message: string) => void;
}

/**
 * A heart-rate strap over any {@link HeartRateTransport}. Reconnects by itself
 * after a dropout (a strap goes quiet when it loses skin contact for a while,
 * or the rider walks out of range).
 */
export class HeartRateMonitor {
  private currentState: ConnectionState = 'disconnected';
  private readonly readings = new Emitter<HeartRateReading>();
  private readonly stateChanges = new Emitter<ConnectionState>();

  private readonly reconnectDelaysMs: readonly number[];
  private readonly maxReconnectAttempts: number;
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectAttempt = 0;
  /** Bumped by disconnect() so stale reconnect attempts stop. */
  private session = 0;

  constructor(
    private readonly transport: HeartRateTransport,
    options: HeartRateMonitorOptions = {},
  ) {
    this.reconnectDelaysMs = options.reconnectDelaysMs ?? [1000, 2000, 5000, 10_000];
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? 30;
    this.now = options.now ?? (() => performance.now());
    this.log = options.log ?? ((message) => console.warn(`[heart rate] ${message}`));

    transport.onNotification((bytes) => this.handleNotification(bytes));
    transport.onDisconnected(() => this.handleDropout());
  }

  get name(): string {
    return this.transport.deviceName ?? 'Heart rate monitor';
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

  /** Close the link and stop any reconnecting. */
  async disconnect(): Promise<void> {
    this.session++;
    this.clearReconnect();
    if (this.currentState !== 'disconnected') this.setState('disconnected');
    try {
      await this.transport.disconnect();
    } catch (error) {
      this.log(`Disconnect failed: ${String(error)}`);
    }
  }

  onReading(listener: (reading: HeartRateReading) => void): Unsubscribe {
    return this.readings.on(listener);
  }

  onStateChange(listener: (state: ConnectionState) => void): Unsubscribe {
    return this.stateChanges.on(listener);
  }

  private handleNotification(bytes: DataLike): void {
    const result = decodeHeartRateMeasurement(bytes);
    if (!result.ok) {
      this.log(`Ignored heart rate notification: ${result.error}`);
      return;
    }
    const { bpm, contact } = result.measurement;
    // No skin contact, or 0 bpm (some straps send 0 before they lock on): no reading.
    const valid = contact !== false && bpm > 0;
    this.readings.emit({ timestamp: this.now(), bpm: valid ? bpm : null });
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
    if (session === this.session) this.setState('connected');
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
