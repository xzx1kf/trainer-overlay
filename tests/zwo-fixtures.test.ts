import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseZwo, totalDuration } from '../src/core';

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/zwo/${name}`, import.meta.url), 'utf8');

describe('.zwo fixtures', () => {
  it('intervals-icu-norwegian-sub-t-6x5m: real intervals.icu export', () => {
    const { workout, warnings } = parseZwo(fixture('intervals-icu-norwegian-sub-t-6x5m.zwo'));
    expect(warnings).toEqual([]);
    expect(workout.name).toBe('Norwegian Sub-T 6x5m');
    expect(workout.description).toMatch(/^Norwegian Sub-Threshold training/);
    // 15 min warm-up + 6 x (5 min on + 90 s off) + 15 min cool-down
    expect(workout.steps).toHaveLength(1 + 12 + 1);
    expect(totalDuration(workout)).toBe(900 + 6 * 390 + 900);
    expect(workout.steps[0]?.target).toEqual({ kind: 'powerRamp', from: 0.5, to: 0.75 });
    expect(workout.steps.slice(1, 3)).toEqual([
      { durationSec: 300, target: { kind: 'power', ftpFraction: 0.9 }, label: 'Interval 1/6' },
      { durationSec: 90, target: { kind: 'power', ftpFraction: 0.5 }, label: 'Recovery 1/6' },
    ]);
    expect(workout.steps.at(-1)?.target).toEqual({ kind: 'powerRamp', from: 0.7, to: 0.45 });
  });

  it('hr-10x3m-140bpm: heart-rate intervals with power recoveries', () => {
    const { workout, warnings } = parseZwo(fixture('hr-10x3m-140bpm.zwo'));
    expect(warnings).toEqual([]);
    expect(workout.name).toBe('HR 10x3m @ 140 bpm');
    // 15 min warm-up + 10 x (3 min at 140 bpm + 1 min at 50 %) + 15 min cool-down
    expect(workout.steps).toHaveLength(1 + 20 + 1);
    expect(totalDuration(workout)).toBe(900 + 10 * 240 + 900);
    expect(workout.steps[0]?.target).toEqual({ kind: 'powerRamp', from: 0.5, to: 0.75 });
    expect(workout.steps.slice(1, 3)).toEqual([
      { durationSec: 180, target: { kind: 'heartRate', bpm: 140 }, label: 'Interval 1/10' },
      { durationSec: 60, target: { kind: 'power', ftpFraction: 0.5 }, label: 'Recovery 1/10' },
    ]);
    expect(workout.steps.at(-1)?.target).toEqual({ kind: 'powerRamp', from: 0.7, to: 0.45 });
  });

  it('hr-6x5m-140bpm: heart-rate version of the 6x5m', () => {
    const { workout, warnings } = parseZwo(fixture('hr-6x5m-140bpm.zwo'));
    expect(warnings).toEqual([]);
    expect(workout.name).toBe('HR 6x5m @ 140 bpm');
    // 15 min warm-up + 6 x (5 min at 140 bpm + 90 s at 50 %) + 15 min cool-down
    expect(workout.steps).toHaveLength(1 + 12 + 1);
    expect(totalDuration(workout)).toBe(900 + 6 * 390 + 900);
    expect(workout.steps.slice(1, 3)).toEqual([
      { durationSec: 300, target: { kind: 'heartRate', bpm: 140 }, label: 'Interval 1/6' },
      { durationSec: 90, target: { kind: 'power', ftpFraction: 0.5 }, label: 'Recovery 1/6' },
    ]);
  });

  it('hr-erg-safety-test: 140 bpm, a lower 125 bpm step, a rest, then 140 bpm again', () => {
    const { workout, warnings } = parseZwo(fixture('hr-erg-safety-test.zwo'));
    expect(warnings).toEqual([]);
    expect(workout.name).toBe('HR ERG safety test');
    expect(totalDuration(workout)).toBe(600 + 360 + 240 + 120 + 360 + 600);
    expect(workout.steps.map((s) => [s.durationSec, s.target])).toEqual([
      [600, { kind: 'powerRamp', from: 0.5, to: 0.75 }],
      [360, { kind: 'heartRate', bpm: 140 }],
      [240, { kind: 'heartRate', bpm: 125 }],
      [120, { kind: 'power', ftpFraction: 0.5 }],
      [360, { kind: 'heartRate', bpm: 140 }],
      [600, { kind: 'powerRamp', from: 0.7, to: 0.45 }],
    ]);
  });

  it('norwegian-sub-t-10x3m: IntervalsRepeat file from the rider', () => {
    const { workout, warnings } = parseZwo(fixture('norwegian-sub-t-10x3m.zwo'));
    expect(warnings).toEqual([]);
    expect(workout.name).toBe('Norwegian Sub-T 10x3m');
    // 15 min warm-up + 10 x (3 min on + 1 min off) + 15 min cool-down
    expect(workout.steps).toHaveLength(1 + 20 + 1);
    expect(totalDuration(workout)).toBe(900 + 10 * 240 + 900);
    expect(workout.steps[0]?.target).toEqual({ kind: 'powerRamp', from: 0.5, to: 0.75 });
    expect(workout.steps[1]).toEqual({
      durationSec: 180,
      target: { kind: 'power', ftpFraction: 0.93 },
      label: 'Interval 1/10',
    });
    expect(workout.steps.at(-1)?.target).toEqual({ kind: 'powerRamp', from: 0.7, to: 0.45 });
  });

  it('all-step-types: every supported element, BOM, comments, CDATA, entities', () => {
    const { workout, warnings } = parseZwo(fixture('all-step-types.zwo'));
    expect(warnings).toEqual([]);
    expect(workout.name).toBe('All step types & friends');
    expect(workout.description).toBe('Covers <every> supported element.');
    expect(workout.steps.map((s) => s.target.kind)).toEqual([
      'powerRamp', // Warmup
      'power', // SteadyState
      'power',
      'power',
      'power',
      'power',
      'power',
      'power', // IntervalsT x3
      'powerRamp', // Ramp
      'free', // FreeRide
      'power', // SteadyState with PowerLow == PowerHigh
      'powerRamp', // Cooldown
    ]);
    expect(totalDuration(workout)).toBe(600 + 300 + 3 * 90 + 120 + 240 + 180 + 300);
  });

  it('unsupported-elements: skips with warnings and keeps the rest', () => {
    const { workout, warnings } = parseZwo(fixture('unsupported-elements.zwo'));
    expect(workout.steps).toHaveLength(2);
    expect(warnings).toEqual([
      'sportType is "run", not "bike"',
      'Skipped unsupported element <MaxEffort> (element 2 of <workout>)',
      'Skipped unsupported element <SolidState> (element 4 of <workout>)',
    ]);
  });

  it('truncated: a cut-off download is an invalid-xml error', () => {
    expect(() => parseZwo(fixture('truncated.zwo'))).toThrow(
      expect.objectContaining({ name: 'ZwoParseError', code: 'invalid-xml' }),
    );
  });
});
