import { describe, expect, it } from 'vitest';
import { buildFecFrame, parseFecFrame, xorChecksum } from './frame';
import { fromHex, toHex } from './test-helpers';

// Page 25 broadcast from the Neo 2 (146 W, 90 rpm). docs/ble/neo2-services.md
const PAGE_25 = 'a4 09 4e 05 19 e7 5a b4 49 92 00 30 1d';

describe('parseFecFrame', () => {
  it('parses a broadcast message into type, channel and page', () => {
    const result = parseFecFrame(fromHex(PAGE_25));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.frame.type).toBe('broadcast');
    expect(result.frame.channel).toBe(5);
    expect(toHex(result.frame.page)).toBe('19 e7 5a b4 49 92 00 30');
  });

  it('parses an acknowledged message', () => {
    const result = parseFecFrame(fromHex('a4 09 4f 05 31 ff ff ff ff ff 90 01 b8'));
    expect(result.ok && result.frame.type).toBe('acknowledged');
  });

  it('accepts a DataView, as Web Bluetooth delivers it', () => {
    // An offset into a larger buffer, like a real notification can be.
    const buffer = new Uint8Array([0, 0, ...fromHex(PAGE_25), 0]).buffer;
    const result = parseFecFrame(new DataView(buffer, 2, 13));
    expect(result.ok && toHex(result.frame.page)).toBe('19 e7 5a b4 49 92 00 30');
  });

  it.each([
    ['wrong-length', 'a4 09 4e 05 19 e7 5a b4 49 92 00 30'],
    ['wrong-length', `${PAGE_25} 00`],
    ['wrong-length', ''],
    ['bad-sync', 'a5 09 4e 05 19 e7 5a b4 49 92 00 30 1c'],
    ['bad-payload-length', 'a4 08 4e 05 19 e7 5a b4 49 92 00 30 1c'],
    ['unsupported-type', 'a4 09 40 05 19 e7 5a b4 49 92 00 30 53'],
    ['bad-checksum', 'a4 09 4e 05 19 e7 5a b4 49 92 00 30 1e'],
  ])('returns %s for %s, without throwing', (code, hex) => {
    const result = parseFecFrame(fromHex(hex));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe(code);
      expect(result.error.message).not.toBe('');
    }
  });

  it('catches a single flipped bit in the page', () => {
    const bytes = fromHex(PAGE_25);
    bytes[9] = bytes[9]! ^ 0x01; // instantaneous power LSB
    const result = parseFecFrame(bytes);
    expect(!result.ok && result.error.code).toBe('bad-checksum');
  });
});

describe('buildFecFrame', () => {
  it('wraps a page as an acknowledged message on channel 5 with checksum', () => {
    expect(toHex(buildFecFrame(fromHex('31 ff ff ff ff ff 90 01')))).toBe(
      'a4 09 4f 05 31 ff ff ff ff ff 90 01 b8',
    );
  });

  it('round-trips through parseFecFrame', () => {
    const page = fromHex('30 ff ff ff ff ff ff 64');
    const result = parseFecFrame(buildFecFrame(page));
    expect(result.ok && toHex(result.frame.page)).toBe(toHex(page));
  });

  it('rejects a page that is not 8 bytes', () => {
    expect(() => buildFecFrame(new Uint8Array(7))).toThrow(RangeError);
  });
});

it('xorChecksum XORs every byte', () => {
  expect(xorChecksum(fromHex('a4 09 4e 05 19 e7 5a b4 49 92 00 30'))).toBe(0x1d);
  expect(xorChecksum(new Uint8Array())).toBe(0);
});
