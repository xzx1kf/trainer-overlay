import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadWorkoutFile } from '../src/core';

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/zwo/${name}`, import.meta.url), 'utf8');

describe('loadWorkoutFile', () => {
  it('loads a real intervals.icu export', () => {
    const name = 'intervals-icu-norwegian-sub-t-6x5m.zwo';
    const result = loadWorkoutFile(name, fixture(name));
    expect(result).toMatchObject({ ok: true, fileName: name, warnings: [] });
    expect(result.ok && result.workout.name).toBe('Norwegian Sub-T 6x5m');
  });

  it('accepts the extension in any case', () => {
    const name = 'intervals-icu-norwegian-sub-t-6x5m.zwo';
    expect(loadWorkoutFile('WORKOUT.ZWO', fixture(name)).ok).toBe(true);
  });

  it('passes on warnings for skipped elements', () => {
    const result = loadWorkoutFile('u.zwo', fixture('unsupported-elements.zwo'));
    expect(result.ok && result.warnings.length).toBeGreaterThan(0);
  });

  it('rejects other file types', () => {
    expect(loadWorkoutFile('ride.fit', 'whatever')).toEqual({
      ok: false,
      fileName: 'ride.fit',
      error: 'ride.fit is not a .zwo workout file.',
    });
  });

  it('explains malformed XML with its position', () => {
    const result = loadWorkoutFile('t.zwo', fixture('truncated.zwo'));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/^t\.zwo is not valid XML: Invalid XML at line \d+/);
  });

  it('explains a document that is not a workout', () => {
    const result = loadWorkoutFile('x.zwo', '<?xml version="1.0"?><html><body/></html>');
    expect(!result.ok && result.error).toMatch(
      /^x\.zwo is not a Zwift workout: Missing <workout_file>/,
    );
  });

  it('explains a step it cannot read', () => {
    const xml =
      '<workout_file><name>Bad</name><workout><SteadyState Duration="abc" Power="0.5"/></workout></workout_file>';
    const result = loadWorkoutFile('bad.zwo', xml);
    expect(!result.ok && result.error).toMatch(
      /^bad\.zwo has a step that cannot be read: .*Duration="abc"/,
    );
  });

  it('rejects a workout with nothing to ride', () => {
    const xml = '<workout_file><name>Empty</name><workout></workout></workout_file>';
    expect(loadWorkoutFile('empty.zwo', xml)).toEqual({
      ok: false,
      fileName: 'empty.zwo',
      error: 'empty.zwo has no steps to ride.',
    });
  });
});
