import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePlannedEvents, plannedWorkoutToWorkout, totalDuration } from '../src/core';

/** Recorded intervals.icu replies (see fixtures/intervals/README.md). */
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/intervals/${name}`, import.meta.url), 'utf8'));

describe('intervals.icu planned workouts: recorded replies', () => {
  const week = parsePlannedEvents(fixture('events-week-resolved.json'));

  it('keeps the rides, by date, and leaves runs and swims out', () => {
    expect(week.map((p) => [p.date, p.name, p.type])).toEqual([
      ['2026-12-16', 'Norwegian Sub-T 6x5m', 'Ride'],
      ['2026-12-18', 'Norwegian Sub-T 3x10m', 'Ride'],
      ['2026-12-20', 'Long', 'Ride'],
      ['2026-12-21', 'Norwegian Sub-T 10x3m', 'Ride'],
    ]);
    expect(week[0]).toMatchObject({ eventId: 151101053, durationSec: 4140, load: 69, ftp: 286 });
    expect(week[0]?.description).toMatch(/^Warmup/);
  });

  it('rides the planned watts, whatever FTP is set here', () => {
    const planned = week[0]!;
    const result = plannedWorkoutToWorkout(planned, 250);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { workout, warnings } = result;
    expect(workout.name).toBe('Norwegian Sub-T 6x5m');
    expect(workout.source).toEqual({ intervalsEventId: 151101053 });
    // 15 min warm-up ramp + 6 x (5 min + 90 s) + 15 min cool-down ramp.
    expect(workout.steps).toHaveLength(1 + 12 + 1);
    expect(totalDuration(workout)).toBe(4140);
    const watts = (f: number) => Math.round(f * 250);
    const [warmup, on, off] = workout.steps;
    expect(warmup?.target.kind).toBe('powerRamp');
    if (warmup?.target.kind === 'powerRamp') {
      expect([watts(warmup.target.from), watts(warmup.target.to)]).toEqual([143, 214]);
    }
    expect(on).toMatchObject({ durationSec: 300 });
    expect(on?.target.kind === 'power' && watts(on.target.ftpFraction)).toBe(260);
    expect(off?.target.kind === 'power' && watts(off.target.ftpFraction)).toBe(143);
    expect(warnings).toEqual([
      'Planned with an FTP of 286 W on intervals.icu (250 W here): the watts are kept as planned.',
    ]);
  });

  it('says nothing about FTP when it matches', () => {
    const result = plannedWorkoutToWorkout(week[0]!, 286);
    expect(result.ok && result.warnings).toEqual([]);
  });

  it('rides a power zone at the middle of its resolved range', () => {
    const result = plannedWorkoutToWorkout(
      week.find((p) => p.name === 'Long')!,
      286,
    );
    expect(result.ok && result.workout.steps).toEqual([
      { durationSec: 4800, target: { kind: 'power', ftpFraction: (158 + 214) / 2 / 286 } },
    ]);
  });

  it('keeps heart-rate steps as bpm targets (the .zwo export drops them)', () => {
    const [planned] = parsePlannedEvents(fixture('events-hr-targets-resolved.json'));
    const result = plannedWorkoutToWorkout(planned!, 286);
    expect(result.ok && result.workout.steps.map((s) => s.target)).toEqual([
      { kind: 'power', ftpFraction: 171 / 286 },
      { kind: 'heartRate', bpm: 124 }, // 85 % LTHR
      { kind: 'heartRate', bpm: 125 }, // HR zone 2: 119–131
      { kind: 'heartRate', bpm: 117 }, // 70–75 % of max HR
    ]);
  });
});
