import type { Workout } from '../../core';

/** Stand-in until a .zwo can be opened from the app (#16). */
export const sampleWorkout: Workout = {
  name: 'Sample: Sub-threshold 6x5m',
  steps: [
    { durationSec: 900, target: { kind: 'powerRamp', from: 0.5, to: 0.75 }, label: 'Warm up' },
    ...Array.from({ length: 6 }, (_, i) => [
      {
        durationSec: 300,
        target: { kind: 'power' as const, ftpFraction: 0.9 },
        label: `Interval ${i + 1}/6`,
      },
      {
        durationSec: 90,
        target: { kind: 'power' as const, ftpFraction: 0.5 },
        label: `Recovery ${i + 1}/6`,
      },
    ]).flat(),
    { durationSec: 600, target: { kind: 'heartRate', bpm: 130 }, label: 'Easy, HR capped' },
    { durationSec: 300, target: { kind: 'free' }, label: 'Spin out' },
  ],
};
