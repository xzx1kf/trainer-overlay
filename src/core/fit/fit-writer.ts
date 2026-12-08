/**
 * Minimal FIT (Flexible and Interoperable Data Transfer) writer: the binary
 * format Garmin, Strava and intervals.icu read activities from.
 *
 *   file   = header (14 bytes) | records … | CRC (uint16)
 *   record = definition message (field layout for a local message number)
 *          | data message (values in that layout)
 *
 * Only what an activity file needs: little-endian, normal record headers,
 * fixed-size numeric fields and fixed-size strings. Values that are missing
 * are written as the base type's "invalid" marker, which readers treat as
 * absent.
 */

export interface FitBaseType {
  /** Base type byte in the definition message. */
  id: number;
  /** Bytes in the field: 1, 2 or 4 for numbers, any 1–255 for strings. */
  size: number;
  /** Value that means "no value". */
  invalid: number;
  min: number;
  max: number;
}

export const FitType = {
  enum: { id: 0x00, size: 1, invalid: 0xff, min: 0, max: 0xfe },
  uint8: { id: 0x02, size: 1, invalid: 0xff, min: 0, max: 0xfe },
  uint16: { id: 0x84, size: 2, invalid: 0xffff, min: 0, max: 0xfffe },
  uint32: { id: 0x86, size: 4, invalid: 0xffffffff, min: 0, max: 0xfffffffe },
  /** Like uint32, but 0 is the invalid value (serial numbers). */
  uint32z: { id: 0x8c, size: 4, invalid: 0, min: 1, max: 0xffffffff },
} as const satisfies Record<string, FitBaseType>;

const STRING_TYPE_ID = 0x07;

/**
 * A string field of `size` bytes: UTF-8, NUL-terminated and padded with NULs.
 * Longer text is cut (at a character boundary) to leave room for the NUL.
 */
export function fitString(size: number): FitBaseType {
  if (!(Number.isInteger(size) && size >= 2 && size <= 255)) {
    throw new RangeError(`String size must be 2–255 bytes, got ${size}`);
  }
  return { id: STRING_TYPE_ID, size, invalid: 0, min: 0, max: 0 };
}

export interface FitField {
  /** Field number within the message, from the FIT profile. */
  num: number;
  type: FitBaseType;
}

/**
 * A value to write; `undefined`/`null` (or out of range) is written as
 * invalid. Strings go in string fields, numbers in numeric ones.
 */
export type FitValue = number | string | null | undefined;

/** Seconds between the Unix epoch and the FIT epoch, 1989-12-31T00:00:00Z. */
export const FIT_EPOCH_OFFSET_SEC = 631_065_600;

/** Unix milliseconds → FIT `date_time` (whole seconds since the FIT epoch). */
export function toFitTime(unixMs: number): number {
  return Math.floor(unixMs / 1000) - FIT_EPOCH_OFFSET_SEC;
}

const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401,
  0x5000, 0x9c01, 0x8801, 0x4400,
];

/** FIT's CRC-16, processed a nibble at a time. */
export function fitCrc(bytes: Uint8Array, crc = 0): number {
  for (const byte of bytes) {
    let tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[byte & 0xf]!;
    tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[(byte >> 4) & 0xf]!;
  }
  return crc;
}

/** UTF-8 bytes of `text`, at most `maxBytes`, never cutting a character in half. */
function encodeString(text: string, maxBytes: number): Uint8Array {
  const encoder = new TextEncoder();
  const out = new Uint8Array(maxBytes);
  const { written } = encoder.encodeInto(text, out);
  return out.subarray(0, written);
}

const HEADER_SIZE = 14;
const PROTOCOL_VERSION = 0x20; // 2.0
/** Profile 21.0: every message and field used here has been in the profile for years. */
const PROFILE_VERSION = 2100;

export class FitWriter {
  private buffer = new Uint8Array(4096);
  private length = 0;
  private readonly layouts = new Map<number, readonly FitField[]>();

  /** Declare that data messages with `local` number carry `global` message with these fields. */
  define(local: number, global: number, fields: readonly FitField[]): void {
    if (!(Number.isInteger(local) && local >= 0 && local <= 15)) {
      throw new RangeError(`Local message number must be 0–15, got ${local}`);
    }
    this.layouts.set(local, fields);
    const bytes = [0x40 | local, 0, 0, global & 0xff, (global >> 8) & 0xff, fields.length];
    for (const field of fields) bytes.push(field.num, field.type.size, field.type.id);
    this.push(bytes);
  }

  /** Write one data message; `values` follow the order of the definition's fields. */
  write(local: number, values: readonly FitValue[]): void {
    const fields = this.layouts.get(local);
    if (!fields) throw new Error(`Local message ${local} has not been defined`);
    if (values.length !== fields.length) {
      throw new RangeError(`Expected ${fields.length} values, got ${values.length}`);
    }
    const bytes = new Uint8Array(1 + fields.reduce((n, f) => n + f.type.size, 0));
    const view = new DataView(bytes.buffer);
    bytes[0] = local;
    let offset = 1;
    fields.forEach((field, i) => {
      const { type } = field;
      const raw = values[i];
      if (type.id === STRING_TYPE_ID) {
        // Empty or missing: all NULs, which readers treat as no value.
        if (typeof raw === 'string') bytes.set(encodeString(raw, type.size - 1), offset);
        offset += type.size;
        return;
      }
      const value =
        typeof raw === 'number' &&
        Number.isFinite(raw) &&
        Math.round(raw) >= type.min &&
        Math.round(raw) <= type.max
          ? Math.round(raw)
          : type.invalid;
      if (type.size === 1) view.setUint8(offset, value);
      else if (type.size === 2) view.setUint16(offset, value, true);
      else view.setUint32(offset, value, true);
      offset += type.size;
    });
    this.push(bytes);
  }

  /** The complete file: header, the messages written so far, and the file CRC. */
  finish(): Uint8Array {
    const header = new Uint8Array(HEADER_SIZE);
    const view = new DataView(header.buffer);
    view.setUint8(0, HEADER_SIZE);
    view.setUint8(1, PROTOCOL_VERSION);
    view.setUint16(2, PROFILE_VERSION, true);
    view.setUint32(4, this.length, true);
    header.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
    view.setUint16(12, fitCrc(header.subarray(0, 12)), true);

    const file = new Uint8Array(HEADER_SIZE + this.length + 2);
    file.set(header, 0);
    file.set(this.buffer.subarray(0, this.length), HEADER_SIZE);
    const crc = fitCrc(file.subarray(0, HEADER_SIZE + this.length));
    new DataView(file.buffer).setUint16(HEADER_SIZE + this.length, crc, true);
    return file;
  }

  private push(bytes: ArrayLike<number>): void {
    if (this.length + bytes.length > this.buffer.length) {
      const bigger = new Uint8Array(Math.max(this.buffer.length * 2, this.length + bytes.length));
      bigger.set(this.buffer.subarray(0, this.length));
      this.buffer = bigger;
    }
    this.buffer.set(bytes, this.length);
    this.length += bytes.length;
  }
}
