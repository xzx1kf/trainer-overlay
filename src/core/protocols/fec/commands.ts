/**
 * Encoders for the FE-C control pages the app writes, wrapped in ANT frames
 * ready for the FE-C send characteristic.
 */
import { buildFecFrame } from './frame';
import { FecPageNumber } from './pages';

/** Clamp range for ERG targets. The Neo 2 is rated to 2200 W. */
export const TARGET_POWER_MIN_W = 0;
export const TARGET_POWER_MAX_W = 2000;

/**
 * Page 49, target power (ERG). Units on the wire are 0.25 W; the target is
 * clamped to {@link TARGET_POWER_MIN_W}–{@link TARGET_POWER_MAX_W}.
 * 100 W -> `a4 09 4f 05 31 ff ff ff ff ff 90 01 b8`.
 */
export function encodeTargetPower(watts: number): Uint8Array {
  if (!Number.isFinite(watts)) throw new RangeError(`Target power must be finite, got ${watts}`);
  const clamped = Math.min(TARGET_POWER_MAX_W, Math.max(TARGET_POWER_MIN_W, watts));
  const quarterWatts = Math.round(clamped * 4);
  return buildFecFrame(
    Uint8Array.of(
      FecPageNumber.targetPower,
      0xff,
      0xff,
      0xff,
      0xff,
      0xff,
      quarterWatts & 0xff,
      quarterWatts >> 8,
    ),
  );
}

/**
 * Page 48, basic resistance, as a percentage (0.5 % steps, clamped to 0–100).
 * 0 % releases ERG: `a4 09 4f 05 30 ff ff ff ff ff ff 00 d7`.
 */
export function encodeBasicResistance(percent: number): Uint8Array {
  if (!Number.isFinite(percent)) {
    throw new RangeError(`Resistance must be finite, got ${percent}`);
  }
  const halfPercent = Math.round(Math.min(100, Math.max(0, percent)) * 2);
  return buildFecFrame(
    Uint8Array.of(FecPageNumber.basicResistance, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, halfPercent),
  );
}
