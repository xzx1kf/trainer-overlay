import { describe, expect, it } from 'vitest';
import { stepAt, targetAt, totalDuration, toWatts } from './timeline';
import type { Workout } from './types';

// 0-60 s warm-up ramp 0.5 -> 0.7, 60-120 s at 0.9 FTP, 120-120 empty step,
// 120-180 s at 150 bpm, 180-210 s free.
const workout: Workout = {
  name: 'Test',
  steps: [
    { durationSec: 60, target: { kind: 'powerRamp', from: 0.5, to: 0.7 }, label: 'Warm up' },
    { durationSec: 60, target: { kind: 'power', ftpFraction: 0.9 }, cadence: 95 },
    { durationSec: 0, target: { kind: 'power', ftpFraction: 2 } },
    { durationSec: 60, target: { kind: 'heartRate', bpm: 150 } },
    { durationSec: 30, target: { kind: 'free' } },
  ],
};

describe('totalDuration', () => {
  it('sums step durations', () => {
    expect(totalDuration(workout)).toBe(210);
  });

  it('is 0 for an empty workout', () => {
    expect(totalDuration({ name: 'Empty', steps: [] })).toBe(0);
  });
});

describe('stepAt', () => {
  it('returns the first step at t = 0', () => {
    expect(stepAt(workout, 0)).toEqual({
      index: 0,
      step: workout.steps[0],
      stepElapsed: 0,
      stepRemaining: 60,
    });
  });

  it('reports elapsed and remaining within a step', () => {
    expect(stepAt(workout, 75)).toMatchObject({ index: 1, stepElapsed: 15, stepRemaining: 45 });
  });

  it('returns the next step exactly at a step edge', () => {
    expect(stepAt(workout, 60)).toMatchObject({ index: 1, stepElapsed: 0, stepRemaining: 60 });
  });

  it('stays in the current step just before the edge', () => {
    expect(stepAt(workout, 59.999)?.index).toBe(0);
  });

  it('skips zero-length steps', () => {
    expect(stepAt(workout, 120)?.index).toBe(3);
  });

  it('returns the last step just before the end', () => {
    expect(stepAt(workout, 209.5)).toMatchObject({ index: 4, stepRemaining: 0.5 });
  });

  it.each([210, 1000, -1, Number.NaN])('returns undefined at t = %s', (t) => {
    expect(stepAt(workout, t)).toBeUndefined();
  });

  it('returns undefined for an empty workout', () => {
    expect(stepAt({ name: 'Empty', steps: [] }, 0)).toBeUndefined();
  });
});

describe('targetAt', () => {
  it.each([
    [0, 0.5],
    [30, 0.6],
    [45, 0.65],
  ])('interpolates the ramp at t = %s to %s FTP', (t, expected) => {
    const target = targetAt(workout, t);
    expect(target?.kind).toBe('power');
    expect(target?.kind === 'power' && target.ftpFraction).toBeCloseTo(expected);
  });

  it('handles descending ramps', () => {
    const cooldown: Workout = {
      name: 'Cool down',
      steps: [{ durationSec: 100, target: { kind: 'powerRamp', from: 0.7, to: 0.3 } }],
    };
    const target = targetAt(cooldown, 75);
    expect(target?.kind === 'power' && target.ftpFraction).toBeCloseTo(0.4);
  });

  it('switches to the next step target at the ramp end', () => {
    expect(targetAt(workout, 60)).toEqual({ kind: 'power', ftpFraction: 0.9 });
  });

  it('passes heart-rate and free targets through', () => {
    expect(targetAt(workout, 150)).toEqual({ kind: 'heartRate', bpm: 150 });
    expect(targetAt(workout, 200)).toEqual({ kind: 'free' });
  });

  it('returns undefined once the workout is over', () => {
    expect(targetAt(workout, 210)).toBeUndefined();
  });
});

describe('toWatts', () => {
  it('converts an FTP fraction to whole watts', () => {
    expect(toWatts({ kind: 'power', ftpFraction: 0.75 }, 250)).toBe(188); // 187.5 rounds up
    expect(toWatts({ kind: 'power', ftpFraction: 0.9 }, 280)).toBe(252);
  });

  it('works on interpolated ramp targets', () => {
    const target = targetAt(workout, 30);
    expect(target && toWatts(target, 200)).toBe(120);
  });

  it('returns undefined for heart-rate and free targets', () => {
    expect(toWatts({ kind: 'heartRate', bpm: 150 }, 250)).toBeUndefined();
    expect(toWatts({ kind: 'heartRate', lthrFraction: 0.9 }, 250)).toBeUndefined();
    expect(toWatts({ kind: 'free' }, 250)).toBeUndefined();
  });

  it.each([0, -100, Number.NaN, Number.POSITIVE_INFINITY])('rejects FTP = %s', (ftp) => {
    expect(() => toWatts({ kind: 'power', ftpFraction: 1 }, ftp)).toThrow(RangeError);
  });
});
