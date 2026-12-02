/**
 * ANT message framing used by Tacx FE-C over BLE. Each BLE write or
 * notification carries exactly one ANT message holding one 8-byte FE-C page:
 *
 *   A4 | 09 | type | channel | page[8] | checksum
 *   sync len  4E = broadcast (trainer -> app)   XOR of all preceding bytes
 *            4F = acknowledged (app -> trainer)
 *
 * See docs/ble/neo2-services.md.
 */

export const ANT_SYNC = 0xa4;
/** Bytes after the type byte: channel + 8-byte page. */
export const ANT_PAYLOAD_LENGTH = 0x09;
export const FEC_CHANNEL = 0x05;
export const FEC_PAGE_LENGTH = 8;
export const FEC_MESSAGE_LENGTH = 4 + FEC_PAGE_LENGTH + 1;

export const AntMessageType = {
  broadcast: 0x4e,
  acknowledged: 0x4f,
} as const;
export type AntMessageTypeName = keyof typeof AntMessageType;

export interface FecFrame {
  type: AntMessageTypeName;
  channel: number;
  /** The 8-byte FE-C data page (a view into the input, not a copy). */
  page: Uint8Array;
}

export type FecFrameErrorCode =
  'wrong-length' | 'bad-sync' | 'bad-payload-length' | 'unsupported-type' | 'bad-checksum';

export interface FecFrameError {
  code: FecFrameErrorCode;
  message: string;
}

export type FecFrameResult = { ok: true; frame: FecFrame } | { ok: false; error: FecFrameError };

/** Bytes as Web Bluetooth delivers them (DataView) or as tests build them. */
export type DataLike = DataView | Uint8Array;

/** View a DataView or Uint8Array as bytes, without copying. */
export function asBytes(data: DataLike): Uint8Array {
  return data instanceof Uint8Array
    ? data
    : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/** XOR of every byte. */
export function xorChecksum(bytes: Uint8Array): number {
  let sum = 0;
  for (const byte of bytes) sum ^= byte;
  return sum;
}

const hex = (n: number) => `0x${n.toString(16).padStart(2, '0')}`;

/**
 * Parse one ANT message. Never throws: malformed input (a corrupt or
 * unexpected notification) comes back as `{ ok: false, error }` so the
 * caller can log it and carry on.
 */
export function parseFecFrame(data: DataLike): FecFrameResult {
  const bytes = asBytes(data);
  const fail = (code: FecFrameErrorCode, message: string): FecFrameResult => ({
    ok: false,
    error: { code, message },
  });

  if (bytes.length !== FEC_MESSAGE_LENGTH) {
    return fail('wrong-length', `Expected ${FEC_MESSAGE_LENGTH} bytes, got ${bytes.length}`);
  }
  if (bytes[0] !== ANT_SYNC) return fail('bad-sync', `Expected sync 0xa4, got ${hex(bytes[0]!)}`);
  if (bytes[1] !== ANT_PAYLOAD_LENGTH) {
    return fail('bad-payload-length', `Expected length 0x09, got ${hex(bytes[1]!)}`);
  }
  const typeByte = bytes[2]!;
  const type = (Object.keys(AntMessageType) as AntMessageTypeName[]).find(
    (name) => AntMessageType[name] === typeByte,
  );
  if (!type) return fail('unsupported-type', `Unsupported ANT message type ${hex(typeByte)}`);

  const expected = xorChecksum(bytes.subarray(0, FEC_MESSAGE_LENGTH - 1));
  const actual = bytes[FEC_MESSAGE_LENGTH - 1]!;
  if (actual !== expected) {
    return fail('bad-checksum', `Checksum ${hex(actual)} should be ${hex(expected)}`);
  }

  return {
    ok: true,
    frame: { type, channel: bytes[3]!, page: bytes.subarray(4, 4 + FEC_PAGE_LENGTH) },
  };
}

/** Wrap an 8-byte page in an acknowledged ANT message, ready to write to the trainer. */
export function buildFecFrame(page: Uint8Array): Uint8Array {
  if (page.length !== FEC_PAGE_LENGTH) {
    throw new RangeError(`FE-C page must be ${FEC_PAGE_LENGTH} bytes, got ${page.length}`);
  }
  const message = new Uint8Array(FEC_MESSAGE_LENGTH);
  message.set([ANT_SYNC, ANT_PAYLOAD_LENGTH, AntMessageType.acknowledged, FEC_CHANNEL]);
  message.set(page, 4);
  message[FEC_MESSAGE_LENGTH - 1] = xorChecksum(message.subarray(0, FEC_MESSAGE_LENGTH - 1));
  return message;
}
