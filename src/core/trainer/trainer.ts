import type { Unsubscribe } from './emitter';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected';

/** One sample of live data from the trainer (and any paired sensors). */
export interface TrainerData {
  /** Milliseconds on a monotonic clock (`performance.now()` time base). */
  timestamp: number;
  powerW: number;
  cadenceRpm?: number;
  heartRateBpm?: number;
}

/**
 * Everything the app knows about a trainer. FE-C over BLE (#8/#9), FTMS
 * later, and the simulator all implement this, so nothing else in the app
 * talks to Bluetooth directly.
 */
export interface Trainer {
  /** Human-readable name, e.g. "Tacx Neo 2" or "Simulated trainer". */
  readonly name: string;
  readonly state: ConnectionState;

  /** Resolves once connected. Calling it while connected does nothing. */
  connect(): Promise<void>;
  /** Resolves once disconnected. Safe to call in any state. */
  disconnect(): Promise<void>;

  /**
   * Hold this many watts (ERG mode). Watts are rounded to an integer.
   * `null` releases ERG so the rider sets the power (free ride, HR steps).
   * Rejects when not connected or for negative / non-finite watts.
   */
  setTargetPower(watts: number | null): Promise<void>;

  onData(listener: (data: TrainerData) => void): Unsubscribe;
  onStateChange(listener: (state: ConnectionState) => void): Unsubscribe;
}

/** Shared argument check for {@link Trainer.setTargetPower} implementations. */
export function normalizeTargetWatts(watts: number | null): number | null {
  if (watts === null) return null;
  if (!(Number.isFinite(watts) && watts >= 0)) {
    throw new RangeError(`Target power must be a number of watts >= 0, got ${watts}`);
  }
  return Math.round(watts);
}
