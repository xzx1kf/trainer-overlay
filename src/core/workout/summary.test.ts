import { describe, expect, it } from 'vitest';
import { summarizeWorkout } from './summary';
import type { Workout } from './types';

describe('summarizeWorkout', () => {
  it('gives IF 1 and TSS 100 for an hour at FTP', () => {
    const w: Workout = {
      name: 'FTP hour',
      steps: [{ durationSec: 3600, target: { kind: 'power', ftpFraction: 1 } }],
    };
    expect(summarizeWorkout(w)).toEqual({
      totalSec: 3600,
      stepCount: 1,
      powerSec: 3600,
      heartRateSec: 0,
      freeSec: 0,
      intensityFactor: 1,
      tss: 100,
    });
  });

  it('weights hard efforts above their average, like normalized power', () => {
    // 30 min at 50 % + 30 min at 100 %: average 75 %, IF = ((0.5⁴ + 1) / 2)^¼ ≈ 0.85.
    const w: Workout = {
      name: 'Mixed',
      steps: [
        { durationSec: 1800, target: { kind: 'power', ftpFraction: 0.5 } },
        { durationSec: 1800, target: { kind: 'power', ftpFraction: 1 } },
      ],
    };
    const s = summarizeWorkout(w);
    expect(s.intensityFactor).toBeCloseTo(((0.0625 + 1) / 2) ** 0.25, 6);
    expect(s.tss).toBeCloseTo(s.intensityFactor! ** 2 * 100, 6);
  });

  it('integrates ramps exactly', () => {
    // Mean of x⁴ for x from 0 to 1 is 1/5.
    const ramp: Workout = {
      name: 'Ramp',
      steps: [{ durationSec: 600, target: { kind: 'powerRamp', from: 0, to: 1 } }],
    };
    expect(summarizeWorkout(ramp).intensityFactor).toBeCloseTo(0.2 ** 0.25, 9);

    // A "ramp" with equal ends is a steady step.
    const flat: Workout = {
      name: 'Flat',
      steps: [{ durationSec: 600, target: { kind: 'powerRamp', from: 0.8, to: 0.8 } }],
    };
    expect(summarizeWorkout(flat).intensityFactor).toBeCloseTo(0.8, 9);

    // Downward ramps work the same.
    const down: Workout = {
      name: 'Down',
      steps: [{ durationSec: 600, target: { kind: 'powerRamp', from: 1, to: 0 } }],
    };
    expect(summarizeWorkout(down).intensityFactor).toBeCloseTo(0.2 ** 0.25, 9);
  });

  it('counts HR and free time separately and leaves them out of the estimate', () => {
    const w: Workout = {
      name: 'Mixed kinds',
      steps: [
        { durationSec: 1800, target: { kind: 'power', ftpFraction: 0.8 } },
        { durationSec: 0, target: { kind: 'power', ftpFraction: 2 } },
        { durationSec: 600, target: { kind: 'heartRate', bpm: 130 } },
        { durationSec: 300, target: { kind: 'free' } },
      ],
    };
    const s = summarizeWorkout(w);
    expect(s).toMatchObject({
      totalSec: 2700,
      stepCount: 3,
      powerSec: 1800,
      heartRateSec: 600,
      freeSec: 300,
    });
    expect(s.intensityFactor).toBeCloseTo(0.8, 9);
    expect(s.tss).toBeCloseTo(0.5 * 0.64 * 100, 9);
  });

  it('has no estimate without power steps', () => {
    const s = summarizeWorkout({
      name: 'HR only',
      steps: [{ durationSec: 1200, target: { kind: 'heartRate', bpm: 140 } }],
    });
    expect(s.intensityFactor).toBeUndefined();
    expect(s.tss).toBeUndefined();
    expect(summarizeWorkout({ name: 'Empty', steps: [] })).toEqual({
      totalSec: 0,
      stepCount: 0,
      powerSec: 0,
      heartRateSec: 0,
      freeSec: 0,
    });
  });
});
