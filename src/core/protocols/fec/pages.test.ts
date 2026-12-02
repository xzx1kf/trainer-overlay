import { describe, expect, it } from 'vitest';
import { averagePowerBetween, decodeFecPage, type SpecificTrainerDataPage } from './pages';
import { fromHex, toHex } from './test-helpers';

const decode = (hex: string) => {
  const result = decodeFecPage(fromHex(hex));
  if (!result.ok) throw new Error(result.error);
  return result.page;
};

describe('page 16: general FE data', () => {
  it('decodes a Neo 2 sample', () => {
    // Page of a4 09 4e 05 10 19 b6 5c 36 22 ff 34 da (ERG capture)
    expect(decode('10 19 b6 5c 36 22 ff 34')).toEqual({
      kind: 'generalFeData',
      page: 16,
      equipmentType: 25,
      elapsedTimeRaw: 0xb6,
      distanceRaw: 0x5c,
      speedMps: 8.758,
      heartRateBpm: null,
      distanceEnabled: true,
      virtualSpeed: false,
      feState: 'in-use',
      lapToggle: false,
    });
  });

  it('decodes heart rate, virtual speed, lap toggle and invalid speed', () => {
    expect(decode('10 19 00 00 ff ff 8c ab')).toMatchObject({
      speedMps: null,
      heartRateBpm: 140,
      virtualSpeed: true,
      distanceEnabled: false,
      feState: 'ready',
      lapToggle: true,
    });
  });
});

describe('page 25: specific trainer data', () => {
  it('decodes 146 W at 90 rpm', () => {
    expect(decode('19 e7 5a b4 49 92 00 30')).toEqual({
      kind: 'specificTrainerData',
      page: 25,
      eventCount: 0xe7,
      cadenceRpm: 90,
      accumulatedPowerW: 0x49b4,
      instantaneousPowerW: 146,
      powerCalibrationRequired: false,
      resistanceCalibrationRequired: false,
      userConfigurationRequired: false,
      targetPowerStatus: 'at-target',
      feState: 'in-use',
      lapToggle: false,
    });
  });

  it('uses the low nibble of byte 6 as power bits 8-11', () => {
    // 0x4b0 = 1200 W
    expect(decode('19 00 5a 00 00 b0 04 30')).toMatchObject({ instantaneousPowerW: 1200 });
  });

  it('decodes trainer status bits independently of power', () => {
    expect(decode('19 00 5a 00 00 b0 74 30')).toMatchObject({
      instantaneousPowerW: 1200,
      powerCalibrationRequired: true,
      resistanceCalibrationRequired: true,
      userConfigurationRequired: true,
    });
    expect(decode('19 00 5a 00 00 00 20 30')).toMatchObject({
      powerCalibrationRequired: false,
      resistanceCalibrationRequired: true,
      userConfigurationRequired: false,
    });
  });

  it.each([
    [0x30, 'at-target'],
    [0x31, 'speed-too-low'],
    [0x32, 'speed-too-high'],
    [0x33, 'limit-reached'],
  ])('decodes flags byte 0x%s as %s', (flags, status) => {
    const hex = `19 00 5a 00 00 00 00 ${flags.toString(16)}`;
    expect(decode(hex)).toMatchObject({ targetPowerStatus: status });
  });

  it('reports invalid cadence and power as null', () => {
    expect(decode('19 00 ff 00 00 ff 0f 30')).toMatchObject({
      cadenceRpm: null,
      instantaneousPowerW: null,
    });
  });
});

describe('page 71: command status', () => {
  it('decodes a confirmed 100 W ERG target', () => {
    const page = decode('47 31 ac 00 ff ff 90 01');
    expect(page).toMatchObject({
      kind: 'commandStatus',
      page: 71,
      lastCommandPage: 49,
      sequence: 0xac,
      status: 'pass',
      statusCode: 0,
      targetPowerW: 100,
    });
    expect(page.kind === 'commandStatus' && toHex(page.data)).toBe('ff ff 90 01');
  });

  it('decodes a confirmed 0 % basic resistance', () => {
    expect(decode('47 30 b1 00 ff ff ff 00')).toMatchObject({
      lastCommandPage: 48,
      status: 'pass',
      resistancePercent: 0,
    });
  });

  it('has no target fields for other commands', () => {
    const page = decode('47 33 ab 00 ff 20 4e 50');
    expect(page).toMatchObject({ lastCommandPage: 51, status: 'pass' });
    expect(page).not.toHaveProperty('targetPowerW');
    expect(page).not.toHaveProperty('resistancePercent');
  });

  it.each([
    [1, 'fail'],
    [2, 'not-supported'],
    [3, 'rejected'],
    [4, 'pending'],
    [0xff, 'uninitialized'],
    [9, 'unknown'],
  ])('decodes status %s as %s', (code, status) => {
    const hex = `47 31 01 ${code.toString(16).padStart(2, '0')} ff ff 90 01`;
    expect(decode(hex)).toMatchObject({ status, statusCode: code });
  });

  it('reports "no command yet" as null', () => {
    expect(decode('47 ff ff ff ff ff ff ff')).toMatchObject({
      lastCommandPage: null,
      sequence: null,
      status: 'uninitialized',
    });
  });

  it('copies the data bytes, so later writes to the input do not change it', () => {
    const bytes = fromHex('47 31 ac 00 ff ff 90 01');
    const result = decodeFecPage(bytes);
    bytes[6] = 0;
    expect(result.ok && result.page.kind === 'commandStatus' && toHex(result.page.data)).toBe(
      'ff ff 90 01',
    );
  });
});

describe('unknown pages', () => {
  it('returns the page number and raw bytes', () => {
    // Page 80, manufacturer info, as broadcast by the Neo 2.
    const page = decode('50 ff ff 01 59 00 22 0b');
    expect(page).toMatchObject({ kind: 'unknown', page: 80 });
    expect(page.kind === 'unknown' && toHex(page.raw)).toBe('50 ff ff 01 59 00 22 0b');
  });
});

it('rejects a page that is not 8 bytes, without throwing', () => {
  expect(decodeFecPage(fromHex('19 e7 5a'))).toEqual({
    ok: false,
    error: 'FE-C page must be 8 bytes, got 3',
  });
});

describe('averagePowerBetween', () => {
  const sample = (eventCount: number, accumulatedPowerW: number) =>
    ({ eventCount, accumulatedPowerW }) satisfies Partial<SpecificTrainerDataPage>;

  it('averages over the events between two samples', () => {
    expect(averagePowerBetween(sample(10, 1000), sample(12, 1300))).toBe(150);
  });

  it('handles both counters rolling over', () => {
    expect(averagePowerBetween(sample(255, 65500), sample(1, 236))).toBe(136);
  });

  it('is null when no new event arrived (a repeated notification)', () => {
    expect(averagePowerBetween(sample(10, 1000), sample(10, 1000))).toBeNull();
  });
});
