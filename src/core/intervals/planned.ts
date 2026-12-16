/**
 * Planned workouts from the intervals.icu calendar (#48).
 *
 * Source: `GET /api/v1/athlete/0/events?category=WORKOUT&resolve=true`. Each
 * event's `workout_doc` holds its steps as intervals.icu parsed them, and
 * `resolve=true` adds `_power` (watts) and `_hr` (bpm) worked out with the
 * rider's FTP, LTHR and zones on intervals.icu.
 *
 * Why not the `.zwo` intervals.icu can export: it drops heart-rate targets
 * (an HR step becomes `<SteadyState Duration="300"/>`). See
 * tests/fixtures/intervals/README.md.
 *
 * Targets are converted from the resolved watts and bpm, so a ride holds
 * exactly what was planned (260 W stays 260 W) whatever FTP is set here.
 * Pure: the main process validates the reply with it, the renderer converts.
 */
import type { Step, Target, Workout } from '../workout/types';
import { totalDuration } from '../workout/timeline';
import type { WorkoutLoad } from '../workout/load';

/** One planned ride from the calendar, as the app keeps it. */
export interface PlannedWorkout {
  /** intervals.icu event id: pairs the uploaded ride with this plan. */
  eventId: number;
  /** Local date, yyyy-MM-dd. */
  date: string;
  name: string;
  /** intervals.icu activity type, e.g. "Ride" or "VirtualRide". */
  type: string;
  /** Planned duration in seconds, if intervals.icu gave one. */
  durationSec?: number;
  /** Planned training load, if given. */
  load?: number;
  description?: string;
  /** The FTP intervals.icu resolved the targets with, if given. */
  ftp?: number;
  /** The steps, as sent (`workout_doc.steps`); checked when converted. */
  steps: unknown[];
}

/** Most planned workouts kept from one reply (a week is usually under 20). */
export const MAX_PLANNED_WORKOUTS = 100;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Cycling types only: a run or swim can't be ridden on the trainer. */
function isRide(type: unknown): type is string {
  return typeof type === 'string' && /Ride$/.test(type);
}

/**
 * The rides with steps in an events reply, by date. Anything malformed is
 * left out rather than failing the list: the reply comes from the network.
 */
export function parsePlannedEvents(reply: unknown): PlannedWorkout[] {
  if (!Array.isArray(reply)) return [];
  const planned: PlannedWorkout[] = [];
  for (const event of reply) {
    if (!isRecord(event) || event['category'] !== 'WORKOUT' || !isRide(event['type'])) continue;
    const { id, start_date_local: start, name, workout_doc: doc } = event;
    if (!Number.isInteger(id) || typeof start !== 'string') continue;
    const date = /^(\d{4}-\d{2}-\d{2})/.exec(start)?.[1];
    if (!date || !isRecord(doc) || !Array.isArray(doc['steps']) || doc['steps'].length === 0) {
      continue;
    }
    const p: PlannedWorkout = {
      eventId: id as number,
      date,
      name: typeof name === 'string' && name.trim() ? name.trim() : 'Planned workout',
      type: event['type'] as string,
      steps: doc['steps'],
    };
    const duration = positive(doc['duration']) ? doc['duration'] : event['moving_time'];
    if (positive(duration)) p.durationSec = duration;
    if (positive(event['icu_training_load'])) p.load = event['icu_training_load'];
    if (typeof event['description'] === 'string' && event['description'].trim()) {
      p.description = event['description'].trim();
    }
    if (positive(doc['ftp'])) p.ftp = doc['ftp'];
    planned.push(p);
  }
  planned.sort((a, b) => a.date.localeCompare(b.date) || a.eventId - b.eventId);
  return planned.slice(0, MAX_PLANNED_WORKOUTS);
}

/** A resolved `_power` / `_hr`: `value`, or a `start`–`end` range. */
interface Resolved {
  value?: number;
  start?: number;
  end?: number;
}

function resolved(v: unknown): Resolved | null {
  if (!isRecord(v)) return null;
  const r: Resolved = {};
  for (const k of ['value', 'start', 'end'] as const) if (positive(v[k])) r[k] = v[k];
  return Object.keys(r).length > 0 ? r : null;
}

/** The single number a range stands for: its value, else its middle. */
function middle(r: Resolved): number | undefined {
  if (r.value !== undefined) return r.value;
  if (r.start !== undefined && r.end !== undefined) return (r.start + r.end) / 2;
  return r.start ?? r.end;
}

/** Most steps after repeats are expanded: a guard against a runaway reply. */
const MAX_STEPS = 2000;

class Converter {
  readonly steps: Step[] = [];
  readonly warnings = new Set<string>();

  constructor(
    private readonly riderFtp: number,
    private readonly planFtp: number | undefined,
  ) {}

  add(raw: unknown, depth = 0): void {
    if (!isRecord(raw) || this.steps.length >= MAX_STEPS) return;
    const children = raw['steps'];
    if (Array.isArray(children)) {
      const reps = Number.isInteger(raw['reps']) && (raw['reps'] as number) > 0 ? raw['reps'] : 1;
      if (depth > 4) {
        this.warnings.add('Skipped repeats nested too deeply');
        return;
      }
      for (let i = 0; i < (reps as number); i++) {
        for (const child of children) this.add(child, depth + 1);
      }
      return;
    }
    if (!positive(raw['duration'])) {
      this.warnings.add('Skipped a step without a duration (distance steps are not supported)');
      return;
    }
    const step: Step = { durationSec: raw['duration'], target: this.target(raw) };
    const cadence = isRecord(raw['cadence']) ? raw['cadence']['value'] : undefined;
    if (positive(cadence)) step.cadence = Math.round(cadence);
    if (typeof raw['text'] === 'string' && raw['text'].trim()) step.label = raw['text'].trim();
    this.steps.push(step);
  }

  private target(raw: Record<string, unknown>): Target {
    if (isRecord(raw['power'])) return this.power(raw['power'], resolved(raw['_power']), raw);
    if (isRecord(raw['hr'])) return this.heartRate(raw['hr'], resolved(raw['_hr']));
    if (raw['pace'] !== undefined) {
      this.warnings.add('Pace targets are not supported: those steps are free riding');
    }
    return { kind: 'free' };
  }

  private power(
    spec: Record<string, unknown>,
    watts: Resolved | null,
    raw: Record<string, unknown>,
  ): Target {
    const units = spec['units'];
    // Resolved watts when given; else what can be worked out from the spec itself.
    const fallback = (v: unknown): number | undefined => {
      if (!positive(v)) return undefined;
      if (units === 'w') return v;
      if (units === '%ftp' && this.planFtp) return (v / 100) * this.planFtp;
      return undefined;
    };
    const w: Resolved = watts ?? {};
    if (!watts) {
      const value = fallback(spec['value']);
      const start = fallback(spec['start']);
      const end = fallback(spec['end']);
      if (value !== undefined) w.value = value;
      if (start !== undefined) w.start = start;
      if (end !== undefined) w.end = end;
    }
    const fraction = (w: number) => w / this.riderFtp;
    if (raw['ramp'] === true && w.start !== undefined && w.end !== undefined) {
      return { kind: 'powerRamp', from: fraction(w.start), to: fraction(w.end) };
    }
    const mid = middle(w);
    if (mid === undefined) {
      this.warnings.add(
        `Could not read a power target (${String(units)}): those steps are free riding`,
      );
      return { kind: 'free' };
    }
    return { kind: 'power', ftpFraction: fraction(mid) };
  }

  private heartRate(spec: Record<string, unknown>, bpm: Resolved | null): Target {
    const mid = bpm && middle(bpm);
    if (mid !== undefined && mid !== null) return { kind: 'heartRate', bpm: Math.round(mid) };
    // Unresolved % LTHR still works, against the LTHR set here.
    if (spec['units'] === '%lthr' && positive(spec['value'])) {
      return { kind: 'heartRate', lthrFraction: spec['value'] / 100 };
    }
    this.warnings.add(
      `Could not read a heart-rate target (${String(spec['units'])}): those steps are free riding`,
    );
    return { kind: 'free' };
  }
}

/**
 * Turn a planned workout into one the app can ride, like an opened `.zwo`.
 * `riderFtp` is the FTP set here: targets keep intervals.icu's watts, so
 * the fractions are of this FTP.
 */
export function plannedWorkoutToWorkout(planned: PlannedWorkout, riderFtp: number): WorkoutLoad {
  const fileName = `intervals.icu: ${planned.name}`;
  const converter = new Converter(riderFtp, planned.ftp);
  for (const step of planned.steps) converter.add(step);
  const workout: Workout = {
    name: planned.name,
    steps: converter.steps,
    source: { intervalsEventId: planned.eventId },
  };
  if (planned.description) workout.description = planned.description;
  if (totalDuration(workout) <= 0) {
    return { ok: false, fileName, error: `${planned.name} has no steps to ride.` };
  }
  const warnings = [...converter.warnings];
  if (planned.ftp !== undefined && Math.round(planned.ftp) !== Math.round(riderFtp)) {
    warnings.unshift(
      `Planned with an FTP of ${Math.round(planned.ftp)} W on intervals.icu (${Math.round(riderFtp)} W here): ` +
        'the watts are kept as planned.',
    );
  }
  return { ok: true, fileName, workout, warnings };
}
