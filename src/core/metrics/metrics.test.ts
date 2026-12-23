import { describe, expect, it } from 'vitest';
import { formatDuration, formatInteger, formatLength, MISSING } from './format';
import { RollingAverage } from './rolling-average';

describe('formatLength', () => {
  it.each([
    [2700, '45 min'],
    [4140, '1 h 9 min'],
    [7200, '2 h'],
    [3599, '1 h'],
    [0, '0 min'],
    [NaN, MISSING],
  ])('%s s is "%s"', (sec, text) => {
    expect(formatLength(sec)).toBe(text);
  });
});

describe('formatDuration', () => {
  it.each([
    [0, '0:00'],
    [5, '0:05'],
    [59.9, '0:59'],
    [60, '1:00'],
    [599, '9:59'],
    [3599, '59:59'],
    [3600, '1:00:00'],
    [3661, '1:01:01'],
    [36000, '10:00:00'],
  ])('%s s rounds down to %s', (sec, text) => {
    expect(formatDuration(sec)).toBe(text);
  });

  it.each([
    [0, '0:00'],
    [0.1, '0:01'],
    [59.2, '1:00'],
    [60, '1:00'],
    [3599.5, '1:00:00'],
  ])('%s s rounds up to %s', (sec, text) => {
    expect(formatDuration(sec, 'up')).toBe(text);
  });

  it('is not thrown off by float noise at a whole second', () => {
    expect(formatDuration(0.1 + 0.2 + 59.7)).toBe('1:00'); // 60.00000000000001 or 59.999…
    expect(formatDuration(60.0000001, 'up')).toBe('1:00');
  });

  it('shows negatives as 0:00 and non-finite values as missing', () => {
    expect(formatDuration(-5)).toBe('0:00');
    expect(formatDuration(Number.NaN)).toBe(MISSING);
    expect(formatDuration(Number.POSITIVE_INFINITY, 'up')).toBe(MISSING);
  });
});

describe('formatInteger', () => {
  it('rounds numbers', () => {
    expect(formatInteger(181.6)).toBe('182');
    expect(formatInteger(0)).toBe('0');
  });

  it.each([undefined, null, Number.NaN])('shows %s as --', (v) => {
    expect(formatInteger(v)).toBe('--');
  });
});

describe('RollingAverage', () => {
  it('averages the samples in the window', () => {
    const avg = new RollingAverage(3000);
    expect(avg.value()).toBeUndefined();
    avg.add(0, 100);
    avg.add(1000, 200);
    avg.add(2000, 300);
    expect(avg.value()).toBe(200);
  });

  it('drops samples older than the window', () => {
    const avg = new RollingAverage(3000);
    [0, 1000, 2000, 3000, 4000].forEach((t, i) => avg.add(t, (i + 1) * 100));
    // Window (1000, 4000]: 200 W at 1000 is out, 300/400/500 are in.
    expect(avg.value()).toBe(400);
  });

  it('ignores repeated and out-of-order samples', () => {
    const avg = new RollingAverage(3000);
    avg.add(1000, 100);
    avg.add(1000, 100);
    avg.add(500, 900);
    avg.add(1250, 200);
    expect(avg.value()).toBe(150);
  });

  it('ignores non-finite input and can be cleared', () => {
    const avg = new RollingAverage(3000);
    avg.add(0, Number.NaN);
    avg.add(Number.NaN, 100);
    expect(avg.value()).toBeUndefined();
    avg.add(0, 100);
    avg.clear();
    expect(avg.value()).toBeUndefined();
  });

  it('rejects a non-positive window', () => {
    expect(() => new RollingAverage(0)).toThrow(RangeError);
  });
});
