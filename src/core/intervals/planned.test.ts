import { describe, expect, it } from 'vitest';
import { parsePlannedEvents, plannedWorkoutToWorkout, type PlannedWorkout } from './planned';

const event = (over: Record<string, unknown> = {}) => ({
  id: 1,
  category: 'WORKOUT',
  type: 'Ride',
  start_date_local: '2026-12-16T00:00:00',
  name: 'Test',
  workout_doc: { steps: [{ duration: 60, power: { value: 50, units: '%ftp' } }], ftp: 200 },
  ...over,
});

const planned = (steps: unknown[], over: Partial<PlannedWorkout> = {}): PlannedWorkout => ({
  eventId: 7,
  date: '2026-12-16',
  name: 'Test',
  type: 'Ride',
  steps,
  ...over,
});

describe('parsePlannedEvents', () => {
  it('returns nothing for a reply that is not a list', () => {
    expect(parsePlannedEvents(null)).toEqual([]);
    expect(parsePlannedEvents({ events: [] })).toEqual([]);
  });

  it('keeps every kind of ride, and only workouts with steps', () => {
    const reply = [
      event({ id: 1, type: 'VirtualRide' }),
      event({ id: 2, type: 'GravelRide' }),
      event({ id: 3, type: 'Run' }),
      event({ id: 4, category: 'NOTE' }),
      event({ id: 5, workout_doc: { steps: [] } }),
      event({ id: 6, workout_doc: null }),
      event({ id: 'x' }),
      event({ id: 8, start_date_local: 42 }),
      'junk',
    ];
    expect(parsePlannedEvents(reply).map((p) => p.eventId)).toEqual([1, 2]);
  });

  it('sorts by date and names an unnamed workout', () => {
    const reply = [
      event({ id: 2, start_date_local: '2026-12-18T00:00:00' }),
      event({ id: 1, start_date_local: '2026-12-17T06:30:00', name: '  ' }),
    ];
    expect(parsePlannedEvents(reply).map((p) => [p.eventId, p.date, p.name])).toEqual([
      [1, '2026-12-17', 'Planned workout'],
      [2, '2026-12-18', 'Test'],
    ]);
  });
});

describe('plannedWorkoutToWorkout', () => {
  it('works out watts from the plan when intervals.icu did not resolve them', () => {
    const result = plannedWorkoutToWorkout(
      planned(
        [
          { duration: 60, power: { value: 50, units: '%ftp' } },
          { duration: 60, power: { value: 250, units: 'w' } },
          { duration: 60, ramp: true, power: { start: 50, end: 100, units: '%ftp' } },
        ],
        { ftp: 200 },
      ),
      250,
    );
    expect(result.ok && result.workout.steps.map((s) => s.target)).toEqual([
      { kind: 'power', ftpFraction: 100 / 250 },
      { kind: 'power', ftpFraction: 1 },
      { kind: 'powerRamp', from: 100 / 250, to: 200 / 250 },
    ]);
  });

  it('expands repeats, nested too, and keeps text and cadence', () => {
    const result = plannedWorkoutToWorkout(
      planned([
        {
          reps: 2,
          steps: [
            {
              duration: 30,
              text: 'Hard',
              cadence: { value: 95.4, units: 'rpm' },
              _power: { value: 300 },
            },
            { reps: 2, steps: [{ duration: 10, _power: { value: 100 } }] },
          ],
        },
      ]),
      200,
    );
    expect(
      result.ok && result.workout.steps.map((s) => [s.durationSec, s.label, s.cadence]),
    ).toEqual([
      [30, 'Hard', 95],
      [10, undefined, undefined],
      [10, undefined, undefined],
      [30, 'Hard', 95],
      [10, undefined, undefined],
      [10, undefined, undefined],
    ]);
  });

  it('falls back to % LTHR when a heart-rate target was not resolved', () => {
    const result = plannedWorkoutToWorkout(
      planned([
        { duration: 60, hr: { value: 90, units: '%lthr' } },
        { duration: 60, hr: { value: 2, units: 'hr_zone' } },
      ]),
      200,
    );
    expect(result.ok && result.workout.steps.map((s) => s.target)).toEqual([
      { kind: 'heartRate', lthrFraction: 0.9 },
      { kind: 'free' },
    ]);
    expect(result.ok && result.warnings).toEqual([
      'Could not read a heart-rate target (hr_zone): those steps are free riding',
    ]);
  });

  it('rides free where there is no target, and says so for pace or distance steps', () => {
    const result = plannedWorkoutToWorkout(
      planned([
        { duration: 60 },
        { duration: 60, pace: { value: 80, units: '%pace' } },
        { distance: 1000, power: { value: 50, units: '%ftp' } },
      ]),
      200,
    );
    expect(result.ok && result.workout.steps.map((s) => s.target)).toEqual([
      { kind: 'free' },
      { kind: 'free' },
    ]);
    expect(result.ok && result.warnings).toEqual([
      'Pace targets are not supported: those steps are free riding',
      'Skipped a step without a duration (distance steps are not supported)',
    ]);
  });

  it('refuses a workout with nothing to ride', () => {
    expect(plannedWorkoutToWorkout(planned([{ distance: 1000 }]), 200)).toEqual({
      ok: false,
      fileName: 'intervals.icu: Test',
      error: 'Test has no steps to ride.',
    });
  });
});
