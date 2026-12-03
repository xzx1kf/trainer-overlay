import { describe, expect, it } from 'vitest';
import { fromHex } from '../fec/test-helpers';
import { decodeHeartRateMeasurement } from './heart-rate-measurement';

const decode = (hex: string) => decodeHeartRateMeasurement(fromHex(hex));

describe('decodeHeartRateMeasurement', () => {
  it('reads an 8-bit heart rate with no other fields', () => {
    expect(decode('00 48')).toEqual({ ok: true, measurement: { bpm: 72 } });
  });

  it('reads a 16-bit heart rate (little-endian)', () => {
    expect(decode('01 2c 01')).toEqual({ ok: true, measurement: { bpm: 300 } });
  });

  it('reports sensor contact when the sensor supports it', () => {
    expect(decode('06 8c')).toEqual({ ok: true, measurement: { bpm: 140, contact: true } });
    expect(decode('04 00')).toEqual({ ok: true, measurement: { bpm: 0, contact: false } });
    // Bit 1 alone (supported bit clear) means "not supported": no contact field.
    expect(decode('02 8c')).toEqual({ ok: true, measurement: { bpm: 140 } });
  });

  it('reads energy expended', () => {
    expect(decode('08 64 e8 03')).toEqual({
      ok: true,
      measurement: { bpm: 100, energyExpendedKj: 1000 },
    });
  });

  it('reads RR intervals in 1/1024 s as ms', () => {
    // Polar-style: contact detected + RR, 1024/1024 s = 1000 ms, 512/1024 s = 500 ms.
    expect(decode('16 3c 00 04 00 02')).toEqual({
      ok: true,
      measurement: { bpm: 60, contact: true, rrIntervalsMs: [1000, 500] },
    });
  });

  it('reads every field together, in order', () => {
    expect(decode('1f 96 00 0a 00 00 04')).toEqual({
      ok: true,
      measurement: { bpm: 150, contact: true, energyExpendedKj: 10, rrIntervalsMs: [1000] },
    });
  });

  it('ignores a trailing odd byte after RR intervals and an empty RR list', () => {
    expect(decode('10 50 00 04 ff')).toEqual({
      ok: true,
      measurement: { bpm: 80, rrIntervalsMs: [1000] },
    });
    expect(decode('10 50')).toEqual({ ok: true, measurement: { bpm: 80 } });
  });

  it('accepts a DataView with an offset', () => {
    const buffer = fromHex('ff ff 00 48').buffer;
    expect(decodeHeartRateMeasurement(new DataView(buffer, 2, 2))).toEqual({
      ok: true,
      measurement: { bpm: 72 },
    });
  });

  it.each([
    ['empty', ''],
    ['flags only', '00'],
    ['16-bit flag with one HR byte', '01 48'],
    ['energy flag without energy', '08 48 01'],
  ])('rejects %s', (_, hex) => {
    expect(decode(hex).ok).toBe(false);
  });
});
