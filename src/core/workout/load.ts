import { totalDuration } from './timeline';
import type { Workout } from './types';
import { parseZwo, ZwoParseError } from './zwo';

export type WorkoutLoad =
  | { ok: true; fileName: string; workout: Workout; warnings: string[] }
  /** `error` is a sentence to show the rider. */
  | { ok: false; fileName: string; error: string };

/**
 * Turn an opened or dropped file into a workout, or a message saying why not.
 * Only `.zwo` for now; other formats (intervals.icu) can be added here.
 */
export function loadWorkoutFile(fileName: string, text: string): WorkoutLoad {
  const fail = (error: string): WorkoutLoad => ({ ok: false, fileName, error });

  if (!/\.zwo$/i.test(fileName)) {
    return fail(`${fileName} is not a .zwo workout file.`);
  }

  let parsed;
  try {
    parsed = parseZwo(text);
  } catch (e) {
    if (e instanceof ZwoParseError) {
      const what =
        e.code === 'invalid-xml'
          ? 'is not valid XML'
          : e.code === 'not-a-workout'
            ? 'is not a Zwift workout'
            : 'has a step that cannot be read';
      return fail(`${fileName} ${what}: ${e.message}`);
    }
    throw e;
  }

  if (totalDuration(parsed.workout) <= 0) {
    return fail(`${fileName} has no steps to ride.`);
  }
  return { ok: true, fileName, workout: parsed.workout, warnings: parsed.warnings };
}
