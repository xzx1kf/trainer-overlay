import { describe, expect, it } from 'vitest';
import type { Workout } from '../workout/types';
import { formatStepDuration, profileLabels } from './labels';

const workout: Workout = {
  name: 'Mixed',
  steps: [
    { durationSec: 900, target: { kind: 'powerRamp', from: 0.5, to: 0.75 }, label: 'Warm up' },
    { durationSec: 0, target: { kind: 'free' }, label: 'Marker' },
    { durationSec: 300, target: { kind: 'power', ftpFraction: 0.9 } },
    { durationSec: 90, target: { kind: 'heartRate', bpm: 135 } },
    { durationSec: 90, target: { kind: 'heartRate', lthrFraction: 0.9 } },
    { durationSec: 30, target: { kind: 'free' }, label: 'Spin' },
  ],
};

describe('formatStepDuration', () => {
  it.each([
    [30, '30 s'],
    [60, '1 min'],
    [90, '1:30'],
    [300, '5 min'],
    [605, '10:05'],
    [59.6, '1 min'],
  ])('%s s is "%s"', (sec, text) => {
    expect(formatStepDuration(sec)).toBe(text);
  });
});

describe('profileLabels', () => {
  it('describes every kind of target', () => {
    expect(profileLabels(workout, 285).map((l) => [l.name, l.target, l.shortTarget])).toEqual([
      ['Warm up', '143 to 214 W', '143–214'],
      ['Step 3', '257 W', '257'],
      ['Step 4', '135 bpm', '135'],
      ['Step 5', '90 % LTHR', '90 %'],
      ['Spin', 'Free ride', 'Free'],
    ]);
  });

  it('leaves out zero-length steps and keeps the timeline', () => {
    expect(profileLabels(workout, 285).map((l) => [l.startSec, l.endSec])).toEqual([
      [0, 900],
      [900, 1200],
      [1200, 1290],
      [1290, 1380],
      [1380, 1410],
    ]);
  });

  it('gives the lowest edge of a ramp, and no height without power', () => {
    expect(profileLabels(workout, 285).map((l) => l.height)).toEqual([0.5, 0.9, null, null, null]);
  });

  it('scales only the power of steps from fromSec on', () => {
    const labels = profileLabels(workout, 200, { intensity: 1.05, fromSec: 900 });
    expect(labels.map((l) => l.target)).toEqual([
      '100 to 150 W',
      '189 W',
      '135 bpm',
      '90 % LTHR',
      'Free ride',
    ]);
    expect(labels[1]!.height).toBeCloseTo(0.945);
  });
});
