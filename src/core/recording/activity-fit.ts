/**
 * A recorded ride as a FIT activity file (what Garmin devices write, and
 * what intervals.icu, Strava and Garmin Connect import).
 *
 * Messages are written in time order, as a device would: timer events and
 * one `record` per second, each `lap` when it ends, then `session` and
 * `activity`. Field numbers are from Garmin's FIT profile; tests decode the
 * output with Garmin's own SDK to prove it.
 *
 * Which app made the file: the app has no manufacturer id of its own, so
 * `file_id.manufacturer` stays 255 ("development"), never another company's
 * id. The app's name goes in `file_id.product_name` and in a creator
 * `device_info`, with its version in `file_creator` and `device_info`.
 *
 * Speed and distance are virtual, worked out from power (see
 * {@link virtualSpeedTrack}), and written only when the rider's weight is
 * given.
 */
import {
  FitType,
  FitWriter,
  fitString,
  toFitTime,
  type FitField,
  type FitValue,
} from '../fit/fit-writer';
import type { RecordedLap, RideRecording, RideSample } from './ride-recorder';
import { virtualSpeedTrack, type VirtualSpeedModel } from './virtual-speed';

/** Global message numbers. */
const Mesg = {
  fileId: 0,
  fileCreator: 49,
  deviceInfo: 23,
  event: 21,
  record: 20,
  lap: 19,
  session: 18,
  activity: 34,
} as const;
/** Local message numbers (one definition each). */
const Local = {
  fileId: 0,
  fileCreator: 1,
  deviceInfo: 2,
  event: 3,
  record: 4,
  lap: 5,
  session: 6,
  activity: 7,
} as const;

/** The app's name, as saved rides show it (device / product name). */
export const FIT_PRODUCT_NAME = 'Trainer Overlay';
/** Room for the product name, bytes including the NUL. */
const PRODUCT_NAME_SIZE = 32;

const Enum = {
  fileTypeActivity: 4,
  manufacturerDevelopment: 255,
  /** device_index of the device that created the file. */
  deviceIndexCreator: 0,
  eventTimer: 0,
  eventLap: 9,
  eventActivity: 26,
  eventTypeStart: 0,
  eventTypeStop: 1,
  eventTypeStopAll: 4,
  sportCycling: 2,
  subSportIndoorCycling: 6,
  lapTriggerManual: 0,
  sessionTriggerActivityEnd: 0,
  activityTypeManual: 0,
} as const;

const TIMESTAMP = 253;
const MESSAGE_INDEX = 254;

const f = (num: number, type: FitField['type']): FitField => ({ num, type });

const FIELDS = {
  fileId: [
    f(0, FitType.enum), // type
    f(1, FitType.uint16), // manufacturer
    f(2, FitType.uint16), // product
    f(3, FitType.uint32z), // serial_number
    f(4, FitType.uint32), // time_created
    f(8, fitString(PRODUCT_NAME_SIZE)), // product_name
  ],
  fileCreator: [
    f(0, FitType.uint16), // software_version
  ],
  deviceInfo: [
    f(TIMESTAMP, FitType.uint32),
    f(0, FitType.uint8), // device_index
    f(2, FitType.uint16), // manufacturer
    f(4, FitType.uint16), // product
    f(5, FitType.uint16), // software_version (× 100)
    f(27, fitString(PRODUCT_NAME_SIZE)), // product_name
  ],
  event: [
    f(TIMESTAMP, FitType.uint32),
    f(0, FitType.enum), // event
    f(1, FitType.enum), // event_type
  ],
  record: [
    f(TIMESTAMP, FitType.uint32),
    f(3, FitType.uint8), // heart_rate (bpm)
    f(4, FitType.uint8), // cadence (rpm)
    f(7, FitType.uint16), // power (W)
    f(5, FitType.uint32), // distance (m × 100)
    f(6, FitType.uint16), // speed (m/s × 1000)
  ],
  // lap and session share their stats layout below.
  lap: [
    f(MESSAGE_INDEX, FitType.uint16),
    f(TIMESTAMP, FitType.uint32),
    f(0, FitType.enum), // event
    f(1, FitType.enum), // event_type
    f(2, FitType.uint32), // start_time
    f(7, FitType.uint32), // total_elapsed_time (ms)
    f(8, FitType.uint32), // total_timer_time (ms)
    f(9, FitType.uint32), // total_distance (m × 100)
    f(13, FitType.uint16), // avg_speed (m/s × 1000)
    f(14, FitType.uint16), // max_speed (m/s × 1000)
    f(15, FitType.uint8), // avg_heart_rate
    f(16, FitType.uint8), // max_heart_rate
    f(17, FitType.uint8), // avg_cadence
    f(18, FitType.uint8), // max_cadence
    f(19, FitType.uint16), // avg_power
    f(20, FitType.uint16), // max_power
    f(24, FitType.enum), // lap_trigger
    f(25, FitType.enum), // sport
    f(39, FitType.enum), // sub_sport
  ],
  session: [
    f(MESSAGE_INDEX, FitType.uint16),
    f(TIMESTAMP, FitType.uint32),
    f(0, FitType.enum), // event
    f(1, FitType.enum), // event_type
    f(2, FitType.uint32), // start_time
    f(5, FitType.enum), // sport
    f(6, FitType.enum), // sub_sport
    f(7, FitType.uint32), // total_elapsed_time (ms)
    f(8, FitType.uint32), // total_timer_time (ms)
    f(9, FitType.uint32), // total_distance (m × 100)
    f(14, FitType.uint16), // avg_speed (m/s × 1000)
    f(15, FitType.uint16), // max_speed (m/s × 1000)
    f(16, FitType.uint8), // avg_heart_rate
    f(17, FitType.uint8), // max_heart_rate
    f(18, FitType.uint8), // avg_cadence
    f(19, FitType.uint8), // max_cadence
    f(20, FitType.uint16), // avg_power
    f(21, FitType.uint16), // max_power
    f(25, FitType.uint16), // first_lap_index
    f(26, FitType.uint16), // num_laps
    f(28, FitType.enum), // trigger
  ],
  activity: [
    f(TIMESTAMP, FitType.uint32),
    f(0, FitType.uint32), // total_timer_time (ms)
    f(1, FitType.uint16), // num_sessions
    f(2, FitType.enum), // type
    f(3, FitType.enum), // event
    f(4, FitType.enum), // event_type
    f(5, FitType.uint32), // local_timestamp
  ],
} as const;

/** Average and maximum of each metric; `undefined` when no sample had it. */
export interface Stats {
  avgPower: number | undefined;
  maxPower: number | undefined;
  avgHr: number | undefined;
  maxHr: number | undefined;
  avgCadence: number | undefined;
  maxCadence: number | undefined;
}

/** Average and maximum of each metric over the samples that have it. */
export function sampleStats(samples: readonly RideSample[]): Stats {
  const of = (pick: (s: RideSample) => number | undefined) => {
    const values = samples.map(pick).filter((v): v is number => v !== undefined);
    if (values.length === 0) return { avg: undefined, max: undefined };
    return {
      avg: Math.round(values.reduce((a, b) => a + b, 0) / values.length),
      max: Math.max(...values),
    };
  };
  const power = of((s) => s.powerW);
  const hr = of((s) => s.heartRateBpm);
  const cadence = of((s) => s.cadenceRpm);
  return {
    avgPower: power.avg,
    maxPower: power.max,
    avgHr: hr.avg,
    maxHr: hr.max,
    avgCadence: cadence.avg,
    maxCadence: cadence.max,
  };
}

export interface ActivityFitOptions {
  /** Minutes east of UTC for the activity's local time (e.g. `-new Date().getTimezoneOffset()`). */
  utcOffsetMinutes?: number;
  /** The app's version, e.g. "1.2.3"; written as major.minor. Omit if unknown. */
  softwareVersion?: string;
  /** Write virtual speed and distance with this model; without it, none are written. */
  virtualSpeed?: VirtualSpeedModel;
}

/**
 * "1.2.3" → 102: FIT's software version, major × 100 + minor (shown as
 * 1.02). `undefined` when the text isn't a version or won't fit.
 */
export function fitSoftwareVersion(version: string | undefined): number | undefined {
  const match = /^v?(\d+)\.(\d+)/.exec(version?.trim() ?? '');
  if (!match) return undefined;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (minor > 99) return undefined;
  const value = major * 100 + minor;
  return value <= FitType.uint16.max ? value : undefined;
}

/** Distance, average and maximum speed over part of a ride, in FIT's scaled units. */
interface Movement {
  /** m × 100 */
  distance: number | undefined;
  /** m/s × 1000 */
  avgSpeed: number | undefined;
  maxSpeed: number | undefined;
}

const NO_MOVEMENT: Movement = { distance: undefined, avgSpeed: undefined, maxSpeed: undefined };

/** Encode a finished recording as a FIT activity file. */
export function encodeActivityFit(
  ride: RideRecording,
  options: ActivityFitOptions = {},
): Uint8Array {
  const w = new FitWriter();
  for (const [name, local] of Object.entries(Local) as [keyof typeof Local, number][]) {
    w.define(local, Mesg[name], FIELDS[name]);
  }

  const serial = (Math.floor(ride.startMs / 1000) % 0xfffffffe) + 1;
  const version = fitSoftwareVersion(options.softwareVersion);
  w.write(Local.fileId, [
    Enum.fileTypeActivity,
    Enum.manufacturerDevelopment,
    0,
    // Derived from the start time: a stable, non-zero "serial" per file.
    serial,
    toFitTime(ride.startMs),
    FIT_PRODUCT_NAME,
  ]);
  w.write(Local.fileCreator, [version]);
  w.write(Local.deviceInfo, [
    toFitTime(ride.startMs),
    Enum.deviceIndexCreator,
    Enum.manufacturerDevelopment,
    0,
    version,
    FIT_PRODUCT_NAME,
  ]);

  // Everything that happens during the ride, in time order. At equal times:
  // a lap ends before the next record, and the timer starts before records.
  type Item =
    | { t: number; order: number; kind: 'event'; type: 'start' | 'stop' }
    | { t: number; order: number; kind: 'record'; sample: RideSample }
    | { t: number; order: number; kind: 'lap'; lap: RecordedLap; index: number };
  const items: Item[] = [
    ...ride.events.map((e): Item => ({
      t: e.timeMs,
      order: e.type === 'start' ? 0 : 3,
      kind: 'event',
      type: e.type,
    })),
    ...ride.samples.map((s): Item => ({ t: s.timeMs, order: 2, kind: 'record', sample: s })),
    ...ride.laps.map((lap, index): Item => ({ t: lap.endMs, order: 1, kind: 'lap', lap, index })),
  ];
  items.sort((a, b) => a.t - b.t || a.order - b.order);

  // Speed and distance per sample, and over a stretch of samples.
  const track = options.virtualSpeed
    ? virtualSpeedTrack(ride.samples, options.virtualSpeed)
    : undefined;
  const pointAt = new Map(ride.samples.map((s, i) => [s, track?.[i]]));
  const movement = (from: number, to: number, timerMs: number): Movement => {
    if (!track || to <= from)
      return track ? { distance: 0, avgSpeed: 0, maxSpeed: 0 } : NO_MOVEMENT;
    const before = from > 0 ? track[from - 1]!.distanceM : 0;
    const metres = track[to - 1]!.distanceM - before;
    const max = Math.max(...track.slice(from, to).map((p) => p.speedMps));
    return {
      distance: metres * 100,
      avgSpeed: timerMs > 0 ? (metres / (timerMs / 1000)) * 1000 : 0,
      maxSpeed: max * 1000,
    };
  };

  for (const item of items) {
    const time = toFitTime(item.t);
    if (item.kind === 'event') {
      w.write(Local.event, [
        time,
        Enum.eventTimer,
        item.type === 'start' ? Enum.eventTypeStart : Enum.eventTypeStopAll,
      ]);
    } else if (item.kind === 'record') {
      const s = item.sample;
      const point = pointAt.get(s);
      w.write(Local.record, [
        time,
        s.heartRateBpm,
        s.cadenceRpm,
        s.powerW,
        point && point.distanceM * 100,
        point && point.speedMps * 1000,
      ]);
    } else {
      const { lap, index } = item;
      const lapSamples = ride.samples.filter(
        (s) => s.timeMs >= lap.startMs && s.timeMs < lap.endMs,
      );
      const stats = sampleStats(lapSamples);
      // Samples are in time order, so a lap's are a contiguous run.
      const first = lapSamples.length > 0 ? ride.samples.indexOf(lapSamples[0]!) : 0;
      const moved = movement(first, first + lapSamples.length, lap.timerMs);
      w.write(Local.lap, [
        index,
        time,
        Enum.eventLap,
        Enum.eventTypeStop,
        toFitTime(lap.startMs),
        lap.endMs - lap.startMs,
        lap.timerMs,
        ...movementValues(moved),
        ...statValues(stats),
        Enum.lapTriggerManual,
        Enum.sportCycling,
        Enum.subSportIndoorCycling,
      ]);
    }
  }

  const end = toFitTime(ride.endMs);
  const total = sampleStats(ride.samples);
  w.write(Local.session, [
    0,
    end,
    Enum.eventLap,
    Enum.eventTypeStop,
    toFitTime(ride.startMs),
    Enum.sportCycling,
    Enum.subSportIndoorCycling,
    ride.endMs - ride.startMs,
    ride.timerMs,
    ...movementValues(movement(0, ride.samples.length, ride.timerMs)),
    total.avgHr,
    total.maxHr,
    total.avgCadence,
    total.maxCadence,
    total.avgPower,
    total.maxPower,
    0,
    ride.laps.length,
    Enum.sessionTriggerActivityEnd,
  ]);

  const offsetSec = Math.round((options.utcOffsetMinutes ?? 0) * 60);
  w.write(Local.activity, [
    end,
    ride.timerMs,
    1,
    Enum.activityTypeManual,
    Enum.eventActivity,
    Enum.eventTypeStop,
    end + offsetSec,
  ]);

  return w.finish();
}

/** Distance, avg and max speed in the order the lap and session layouts list them. */
function movementValues(m: Movement): FitValue[] {
  return [m.distance, m.avgSpeed, m.maxSpeed];
}

/** HR, cadence, power avg/max in the order the lap layout lists them. */
function statValues(s: Stats): FitValue[] {
  return [s.avgHr, s.maxHr, s.avgCadence, s.maxCadence, s.avgPower, s.maxPower];
}
