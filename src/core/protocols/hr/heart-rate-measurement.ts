/**
 * Bluetooth Heart Rate service (0x180D), Heart Rate Measurement
 * characteristic (0x2A37). Notifications look like:
 *
 *   flags | HR (uint8 or uint16 LE) | [energy expended uint16] | [RR uint16 …]
 *
 * flags bit 0     HR is uint16 (else uint8)
 *       bits 1–2  sensor contact: 0b10 supported but not detected, 0b11 detected,
 *                 0b0x not supported
 *       bit 3     energy expended (kJ, uint16) present
 *       bit 4     one or more RR intervals (uint16, 1/1024 s) present
 */
import { asBytes, type DataLike } from '../fec/frame';

export const HEART_RATE_SERVICE_UUID = 0x180d;
export const HEART_RATE_MEASUREMENT_UUID = 0x2a37;

export interface HeartRateMeasurement {
  bpm: number;
  /**
   * Whether the strap touches skin. `undefined` when the sensor doesn't say.
   * Without contact, `bpm` is meaningless (often 0 or the last value).
   */
  contact?: boolean;
  /** Cumulative energy expended since reset, in kJ. */
  energyExpendedKj?: number;
  /** Beat-to-beat intervals in ms, oldest first. */
  rrIntervalsMs?: number[];
}

export type HeartRateResult =
  { ok: true; measurement: HeartRateMeasurement } | { ok: false; error: string };

/** Decode one notification. Never throws: malformed input comes back as `{ ok: false }`. */
export function decodeHeartRateMeasurement(data: DataLike): HeartRateResult {
  const bytes = asBytes(data);
  const fail = (error: string): HeartRateResult => ({ ok: false, error });
  if (bytes.length < 2) return fail(`Expected at least 2 bytes, got ${bytes.length}`);

  const flags = bytes[0]!;
  const wide = (flags & 0x01) !== 0;
  const contactBits = (flags >> 1) & 0x03;
  const hasEnergy = (flags & 0x08) !== 0;
  const hasRr = (flags & 0x10) !== 0;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 1;
  const need = (n: number, what: string) =>
    offset + n <= bytes.length ? null : `Too short for ${what} (${bytes.length} bytes)`;

  const hrError = need(wide ? 2 : 1, 'heart rate');
  if (hrError) return fail(hrError);
  const bpm = wide ? view.getUint16(offset, true) : view.getUint8(offset);
  offset += wide ? 2 : 1;

  const measurement: HeartRateMeasurement = { bpm };
  if (contactBits & 0b10) measurement.contact = (contactBits & 0b01) !== 0;

  if (hasEnergy) {
    const energyError = need(2, 'energy expended');
    if (energyError) return fail(energyError);
    measurement.energyExpendedKj = view.getUint16(offset, true);
    offset += 2;
  }

  if (hasRr) {
    const rr: number[] = [];
    while (offset + 2 <= bytes.length) {
      rr.push((view.getUint16(offset, true) * 1000) / 1024);
      offset += 2;
    }
    if (rr.length > 0) measurement.rrIntervalsMs = rr;
  }

  return { ok: true, measurement };
}
