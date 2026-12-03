import type { TrainerData } from '../trainer/trainer';
import type { HeartRateReading } from './heart-rate-monitor';

/**
 * One moment of live data for display: whatever the trainer and the heart
 * rate strap currently know. Every field but the timestamp may be missing.
 */
export interface LiveData {
  /** When the newest contributing sample was taken (ms, monotonic). */
  timestamp: number;
  /** Timestamp of the trainer sample, for averaging power without double counting. */
  powerTimestamp?: number;
  powerW?: number;
  cadenceRpm?: number;
  heartRateBpm?: number;
}

/** A strap reading older than this is not shown (the strap went quiet). */
export const HEART_RATE_MAX_AGE_MS = 5000;

/**
 * Merge the latest trainer sample and the latest strap reading. A fresh strap
 * reading wins over HR reported by the trainer (the simulator can report
 * one); a stale or contact-less one is dropped. `null` when there is nothing.
 */
export function mergeLiveData(
  trainer: TrainerData | null,
  heartRate: HeartRateReading | null,
  now: number,
  maxAgeMs = HEART_RATE_MAX_AGE_MS,
): LiveData | null {
  const strapBpm =
    heartRate && heartRate.bpm !== null && now - heartRate.timestamp <= maxAgeMs
      ? heartRate.bpm
      : undefined;
  const heartRateBpm = strapBpm ?? trainer?.heartRateBpm;

  if (!trainer && heartRateBpm === undefined) return null;

  const data: LiveData = {
    timestamp: Math.max(trainer?.timestamp ?? -Infinity, heartRate?.timestamp ?? -Infinity),
  };
  if (trainer) {
    data.powerTimestamp = trainer.timestamp;
    data.powerW = trainer.powerW;
    if (trainer.cadenceRpm !== undefined) data.cadenceRpm = trainer.cadenceRpm;
  }
  if (heartRateBpm !== undefined) data.heartRateBpm = heartRateBpm;
  return data;
}
