import { describe, expect, it } from 'vitest';
import { totalDuration } from './timeline';
import { parseZwo, ZwoParseError } from './zwo';

/** Wrap step elements in a minimal workout file. */
const zwo = (steps: string, head = '<name>Test</name>') =>
  `<workout_file>${head}<workout>${steps}</workout></workout_file>`;

/** Parse and return the error, failing the test if none is thrown. */
function parseError(xml: string): ZwoParseError {
  try {
    parseZwo(xml);
  } catch (error) {
    if (error instanceof ZwoParseError) return error;
    throw error;
  }
  throw new Error('Expected parseZwo to throw');
}

describe('parseZwo: steps', () => {
  it('parses SteadyState as a fixed power target', () => {
    const { workout } = parseZwo(zwo('<SteadyState Duration="300" Power="0.88"/>'));
    expect(workout.steps).toEqual([
      { durationSec: 300, target: { kind: 'power', ftpFraction: 0.88 } },
    ]);
  });

  it.each([
    ['Warmup', { label: 'Warm up' }],
    ['Cooldown', { label: 'Cool down' }],
    ['Ramp', {}],
  ])('parses %s as a ramp from PowerLow to PowerHigh', (el, label) => {
    const { workout } = parseZwo(zwo(`<${el} Duration="600" PowerLow="0.7" PowerHigh="0.4"/>`));
    expect(workout.steps).toEqual([
      { durationSec: 600, target: { kind: 'powerRamp', from: 0.7, to: 0.4 }, ...label },
    ]);
  });

  it('parses FreeRide as a free target', () => {
    const { workout } = parseZwo(zwo('<FreeRide Duration="240" FlatRoad="1"/>'));
    expect(workout.steps).toEqual([{ durationSec: 240, target: { kind: 'free' } }]);
  });

  it('reads Cadence on any step', () => {
    const { workout } = parseZwo(zwo('<SteadyState Duration="60" Power="0.5" Cadence="95"/>'));
    expect(workout.steps[0]?.cadence).toBe(95);
  });

  it('accepts SteadyState with equal PowerLow/PowerHigh instead of Power', () => {
    const { workout } = parseZwo(
      zwo('<SteadyState Duration="60" PowerLow="0.75" PowerHigh="0.75"/>'),
    );
    expect(workout.steps[0]?.target).toEqual({ kind: 'power', ftpFraction: 0.75 });
  });

  it('treats SteadyState with different PowerLow/PowerHigh as a ramp', () => {
    const { workout } = parseZwo(
      zwo('<SteadyState Duration="60" PowerLow="0.5" PowerHigh="0.6"/>'),
    );
    expect(workout.steps[0]?.target).toEqual({ kind: 'powerRamp', from: 0.5, to: 0.6 });
  });

  it('matches element and attribute names case-insensitively', () => {
    const { workout, warnings } = parseZwo(
      zwo('<steadystate duration="60" power="0.5"/><freeride Duration="30"/>'),
    );
    expect(warnings).toEqual([]);
    expect(workout.steps.map((s) => s.target.kind)).toEqual(['power', 'free']);
  });
});

describe('parseZwo: intervals', () => {
  it('expands IntervalsT into alternating labelled on/off steps', () => {
    const { workout } = parseZwo(
      zwo(
        '<IntervalsT Repeat="2" OnDuration="60" OffDuration="30" OnPower="1.2" OffPower="0.5" Cadence="100" CadenceResting="85"/>',
      ),
    );
    expect(workout.steps).toEqual([
      {
        durationSec: 60,
        target: { kind: 'power', ftpFraction: 1.2 },
        label: 'Interval 1/2',
        cadence: 100,
      },
      {
        durationSec: 30,
        target: { kind: 'power', ftpFraction: 0.5 },
        label: 'Recovery 1/2',
        cadence: 85,
      },
      {
        durationSec: 60,
        target: { kind: 'power', ftpFraction: 1.2 },
        label: 'Interval 2/2',
        cadence: 100,
      },
      {
        durationSec: 30,
        target: { kind: 'power', ftpFraction: 0.5 },
        label: 'Recovery 2/2',
        cadence: 85,
      },
    ]);
  });

  it('accepts IntervalsRepeat as an alias for IntervalsT', () => {
    const attrs = 'Repeat="3" OnDuration="180" OffDuration="60" OnPower="0.93" OffPower="0.5"';
    expect(parseZwo(zwo(`<IntervalsRepeat ${attrs}/>`)).workout).toEqual(
      parseZwo(zwo(`<IntervalsT ${attrs}/>`)).workout,
    );
  });

  it('leaves out off steps with zero duration', () => {
    const { workout } = parseZwo(
      zwo('<IntervalsT Repeat="3" OnDuration="30" OffDuration="0" OnPower="1.5" OffPower="0.5"/>'),
    );
    expect(workout.steps.map((s) => s.label)).toEqual([
      'Interval 1/3',
      'Interval 2/3',
      'Interval 3/3',
    ]);
  });
});

describe('parseZwo: heart-rate targets (our extension)', () => {
  it('reads HeartRate (bpm) and HeartRateLthr on SteadyState, in place of Power', () => {
    const { workout } = parseZwo(
      zwo(
        '<SteadyState Duration="180" HeartRate="140"/>' +
          '<SteadyState Duration="60" HeartRateLthr="0.9" Power="0.7"/>',
      ),
    );
    expect(workout.steps.map((s) => s.target)).toEqual([
      { kind: 'heartRate', bpm: 140 },
      { kind: 'heartRate', lthrFraction: 0.9 },
    ]);
  });

  it('reads OnHeartRate with a power recovery on IntervalsT', () => {
    const { workout } = parseZwo(
      zwo(
        '<IntervalsT Repeat="2" OnDuration="180" OffDuration="60" OnHeartRate="140" OffPower="0.5"/>',
      ),
    );
    expect(workout.steps.map((s) => [s.label, s.target])).toEqual([
      ['Interval 1/2', { kind: 'heartRate', bpm: 140 }],
      ['Recovery 1/2', { kind: 'power', ftpFraction: 0.5 }],
      ['Interval 2/2', { kind: 'heartRate', bpm: 140 }],
      ['Recovery 2/2', { kind: 'power', ftpFraction: 0.5 }],
    ]);
  });

  it('reads OffHeartRateLthr on IntervalsT', () => {
    const { workout } = parseZwo(
      zwo(
        '<IntervalsT Repeat="1" OnDuration="60" OffDuration="60" OnPower="1" OffHeartRateLthr="0.75"/>',
      ),
    );
    expect(workout.steps[1]!.target).toEqual({ kind: 'heartRate', lthrFraction: 0.75 });
  });

  it.each([
    [
      'a fractional bpm',
      '<SteadyState Duration="60" HeartRate="140.5"/>',
      'is not a whole number from 30 to 230',
    ],
    [
      'a bpm out of range',
      '<SteadyState Duration="60" HeartRate="250"/>',
      'is not a whole number from 30 to 230',
    ],
    [
      'a zero LTHR fraction',
      '<SteadyState Duration="60" HeartRateLthr="0"/>',
      'is not a fraction of LTHR',
    ],
    [
      'an LTHR percentage',
      '<SteadyState Duration="60" HeartRateLthr="95"/>',
      'is not a fraction of LTHR',
    ],
    [
      'both bpm and LTHR',
      '<SteadyState Duration="60" HeartRate="140" HeartRateLthr="0.9"/>',
      'give HeartRate or HeartRateLthr, not both',
    ],
  ])('rejects %s', (_, step, message) => {
    const error = parseError(zwo(step));
    expect(error.code).toBe('invalid-attribute');
    expect(error.message).toContain(message);
  });
});

describe('parseZwo: metadata and leniency', () => {
  it('reads name and description', () => {
    const { workout } = parseZwo(
      zwo('', '<name> Sweet spot </name><description>3 x 10 min</description>'),
    );
    expect(workout.name).toBe('Sweet spot');
    expect(workout.description).toBe('3 x 10 min');
  });

  it('defaults a missing name and omits an empty description', () => {
    const { workout } = parseZwo(zwo('', '<description></description>'));
    expect(workout).toEqual({ name: 'Untitled workout', steps: [] });
  });

  it('ignores textevents inside steps and between steps', () => {
    const { workout, warnings } = parseZwo(
      zwo(
        '<SteadyState Duration="60" Power="0.5"><textevent timeoffset="0" message="Go"/></SteadyState>' +
          '<textevent timeoffset="0" message="Loose"/>',
      ),
    );
    expect(warnings).toEqual([]);
    expect(workout.steps).toHaveLength(1);
  });

  it('skips unsupported elements with a warning', () => {
    const { workout, warnings } = parseZwo(
      zwo('<SteadyState Duration="60" Power="0.5"/><MaxEffort Duration="20"/>'),
    );
    expect(workout.steps).toHaveLength(1);
    expect(warnings).toEqual(['Skipped unsupported element <MaxEffort> (element 2 of <workout>)']);
  });

  it('warns when sportType is not bike', () => {
    expect(parseZwo(zwo('', '<sportType>run</sportType>')).warnings).toEqual([
      'sportType is "run", not "bike"',
    ]);
  });

  it('accepts a byte-order mark and XML declaration', () => {
    const { workout } = parseZwo(
      `\uFEFF<?xml version="1.0"?>\n${zwo('<FreeRide Duration="10"/>')}`,
    );
    expect(totalDuration(workout)).toBe(10);
  });
});

describe('parseZwo: errors', () => {
  it.each([
    ['empty input', ''],
    ['plain text', 'not xml'],
    ['mismatched tags', '<workout_file><workout></workout_file>'],
    ['unquoted attribute', zwo('<SteadyState Duration=60 Power="1"/>')],
  ])('throws invalid-xml for %s', (_, xml) => {
    const error = parseError(xml);
    expect(error.code).toBe('invalid-xml');
    expect(error.line).toBeGreaterThan(0);
    expect(error.col).toBeGreaterThan(0);
  });

  it('reports the line of the XML problem', () => {
    const error = parseError(
      '<workout_file>\n<workout>\n<SteadyState>\n</workout>\n</workout_file>',
    );
    expect(error.line).toBe(4);
    expect(error.message).toMatch(/^Invalid XML at line 4/);
  });

  it.each([
    ['a different root', '<html><workout/></html>'],
    ['no <workout>', '<workout_file><name>x</name></workout_file>'],
  ])('throws not-a-workout for %s', (_, xml) => {
    expect(parseError(xml).code).toBe('not-a-workout');
  });

  it('throws invalid-attribute for a missing attribute, naming the element', () => {
    const error = parseError(zwo('<FreeRide Duration="1"/><SteadyState Duration="60"/>'));
    expect(error.code).toBe('invalid-attribute');
    expect(error.message).toBe('<SteadyState> (element 2 of <workout>): missing Power attribute');
  });

  it.each([
    ['non-numeric', '<SteadyState Duration="abc" Power="1"/>'],
    ['empty', '<SteadyState Duration="" Power="1"/>'],
    ['negative', '<SteadyState Duration="-5" Power="1"/>'],
    ['infinite', '<SteadyState Duration="Infinity" Power="1"/>'],
    [
      'fractional repeat',
      '<IntervalsT Repeat="1.5" OnDuration="1" OffDuration="1" OnPower="1" OffPower="1"/>',
    ],
    [
      'zero repeat',
      '<IntervalsT Repeat="0" OnDuration="1" OffDuration="1" OnPower="1" OffPower="1"/>',
    ],
  ])('throws invalid-attribute for a %s value', (_, step) => {
    expect(parseError(zwo(step)).code).toBe('invalid-attribute');
  });

  it('is an Error with a useful name', () => {
    const error = parseError('');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ZwoParseError');
  });
});
