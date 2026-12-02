import { describe, expect, it } from 'vitest';
import { encodeBasicResistance, encodeTargetPower } from './commands';
import { parseFecFrame } from './frame';
import { toHex } from './test-helpers';

describe('encodeTargetPower (page 49)', () => {
  it('matches the 100 W command sent in the spike', () => {
    expect(toHex(encodeTargetPower(100))).toBe('a4 09 4f 05 31 ff ff ff ff ff 90 01 b8');
  });

  it('encodes quarter watts', () => {
    // 250.25 W = 1001 quarter-watts = 0x03e9
    expect(toHex(encodeTargetPower(250.25).subarray(10, 12))).toBe('e9 03');
  });

  it('rounds to the nearest quarter watt', () => {
    expect(toHex(encodeTargetPower(100.1))).toBe(toHex(encodeTargetPower(100)));
  });

  it.each([
    [-50, 0],
    [5000, 2000],
  ])('clamps %s W to %s W', (input, clamped) => {
    expect(toHex(encodeTargetPower(input))).toBe(toHex(encodeTargetPower(clamped)));
  });

  it('produces a valid frame for the maximum target', () => {
    expect(parseFecFrame(encodeTargetPower(2000)).ok).toBe(true);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])('throws for %s', (watts) => {
    expect(() => encodeTargetPower(watts)).toThrow(RangeError);
  });
});

describe('encodeBasicResistance (page 48)', () => {
  it('matches the 0 % release sent in the spike', () => {
    expect(toHex(encodeBasicResistance(0))).toBe('a4 09 4f 05 30 ff ff ff ff ff ff 00 d7');
  });

  it('encodes 0.5 % steps', () => {
    expect(encodeBasicResistance(37.5)[11]).toBe(75);
  });

  it.each([
    [-10, 0],
    [150, 100],
  ])('clamps %s %% to %s %%', (input, clamped) => {
    expect(toHex(encodeBasicResistance(input))).toBe(toHex(encodeBasicResistance(clamped)));
  });

  it('throws for NaN', () => {
    expect(() => encodeBasicResistance(Number.NaN)).toThrow(RangeError);
  });
});
