import { describe, expect, it } from 'vitest';
import type { RideSample } from './ride-recorder';
import { virtualSpeedTrack } from './virtual-speed';

const T0 = Date.UTC(2026, 11, 8, 18, 0, 0);
const kmh = (mps: number) => mps * 3.6;

/** `seconds` samples a second apart from `startSec`, all at `powerW`. */
function steady(powerW: number | undefined, seconds: number, startSec = 0): RideSample[] {
  return Array.from({ length: seconds }, (_, i) => ({
    timeMs: T0 + (startSec + i) * 1000,
    ...(powerW !== undefined ? { powerW } : {}),
  }));
}

const rider = { riderMassKg: 75 };

describe('virtualSpeedTrack', () => {
  it.each([
    [100, 25, 27],
    [150, 29, 31],
    [250, 35, 39],
  ])('settles at a road-like speed for %i W (%i–%i km/h)', (power, low, high) => {
    const track = virtualSpeedTrack(steady(power, 600), rider);
    const end = kmh(track.at(-1)!.speedMps);
    expect(end).toBeGreaterThan(low);
    expect(end).toBeLessThan(high);
    // Steady: the last minute hardly changes.
    expect(Math.abs(end - kmh(track.at(-60)!.speedMps))).toBeLessThan(0.05);
  });

  it('speeds up gradually from standing, not in one jump', () => {
    const track = virtualSpeedTrack(steady(200, 120), rider);
    const final = track.at(-1)!.speedMps;
    expect(track[0]!.speedMps).toBeLessThan(final / 2);
    expect(track[9]!.speedMps).toBeLessThan(final * 0.95);
    for (let i = 1; i < track.length; i++) {
      expect(track[i]!.speedMps).toBeGreaterThanOrEqual(track[i - 1]!.speedMps);
    }
  });

  it('measures distance as speed over time', () => {
    const track = virtualSpeedTrack(steady(150, 3600), rider);
    const avg = track.at(-1)!.distanceM / 3600;
    // An hour at 150 W: about 30 km, a little less for the start.
    expect(track.at(-1)!.distanceM).toBeGreaterThan(28_500);
    expect(track.at(-1)!.distanceM).toBeLessThan(31_000);
    expect(avg).toBeLessThanOrEqual(track.at(-1)!.speedMps);
    // Distance never goes backwards.
    for (let i = 1; i < track.length; i++) {
      expect(track[i]!.distanceM).toBeGreaterThanOrEqual(track[i - 1]!.distanceM);
    }
  });

  it('is slower for a heavier rider at the same power, on a flat road only a little', () => {
    const light = virtualSpeedTrack(steady(200, 600), { riderMassKg: 60 }).at(-1)!.speedMps;
    const heavy = virtualSpeedTrack(steady(200, 600), { riderMassKg: 100 }).at(-1)!.speedMps;
    expect(heavy).toBeLessThan(light);
    expect(kmh(light - heavy)).toBeLessThan(2);
  });

  it('coasts down when power stops (no power counts as 0 W)', () => {
    const track = virtualSpeedTrack([...steady(200, 300), ...steady(undefined, 30, 300)], rider);
    const riding = track[299]!.speedMps;
    const coasting = track[329]!.speedMps;
    expect(coasting).toBeLessThan(riding * 0.8);
    expect(coasting).toBeGreaterThan(0);
  });

  it('starts again from standing after a stop, and counts no distance for the gap', () => {
    const before = steady(200, 300);
    const after = steady(200, 10, 300 + 60); // a minute's pause
    const track = virtualSpeedTrack([...before, ...after], rider);
    const atPause = track[299]!;
    const resumed = track[300]!;
    expect(resumed.speedMps).toBeLessThan(atPause.speedMps / 2);
    // About one second's worth from standing, not a minute's.
    expect(resumed.distanceM - atPause.distanceM).toBeLessThan(5);
  });

  it('is empty for no samples and refuses a nonsense mass', () => {
    expect(virtualSpeedTrack([], rider)).toEqual([]);
    expect(() => virtualSpeedTrack(steady(100, 1), { riderMassKg: Number.NaN })).toThrow(
      RangeError,
    );
    expect(() => virtualSpeedTrack(steady(100, 1), { riderMassKg: -20 })).toThrow(RangeError);
  });
});
