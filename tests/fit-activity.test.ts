/**
 * Our FIT files, decoded by Garmin's official FIT SDK: proves they are valid
 * (header and file CRC, message layout) and that every field means what we
 * think it does (the SDK names fields and applies scales from its profile).
 */
import { Decoder, Stream } from '@garmin/fitsdk';
import { describe, expect, it } from 'vitest';
import {
  encodeActivityFit,
  fitCrc,
  fitSoftwareVersion,
  fitString,
  FitType,
  FitWriter,
  RideRecorder,
  type RecorderInput,
} from '../src/core';

const T0 = Date.UTC(2026, 11, 3, 18, 0, 0);

function decode(bytes: Uint8Array) {
  const decoder = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  return {
    isFit: decoder.isFIT(),
    intact: decoder.checkIntegrity(),
    ...decoder.read(),
  };
}

/**
 * A ride like the real thing: 60 s at 150 W (step 0), 30 s at 250 W (step 1)
 * with a 20 s pause in the middle, then 30 s at 100 W (step 2) without the
 * heart-rate strap, then the workout finishes.
 */
function sampleRide() {
  const r = new RideRecorder('Test intervals');
  const feed = (from: number, to: number, input: Omit<RecorderInput, 'wallTimeMs'>) => {
    for (let ms = from * 1000; ms < to * 1000; ms += 250)
      r.update({ ...input, wallTimeMs: T0 + ms });
  };
  const run = (step: number, w: number, hr?: number) => ({
    state: 'running' as const,
    stepIndex: step,
    data: { powerW: w, cadenceRpm: 90, ...(hr !== undefined ? { heartRateBpm: hr } : {}) },
    targetPowerW: w,
  });
  feed(0, 60, run(0, 150, 120));
  feed(60, 75, run(1, 250, 150));
  feed(75, 95, { state: 'paused', stepIndex: 1, data: null });
  feed(95, 110, run(1, 250, 160));
  feed(110, 140, run(2, 100));
  r.update({ wallTimeMs: T0 + 140_000, state: 'finished', stepIndex: null, data: null });
  return r.finish(T0 + 140_000)!;
}

describe('FitWriter', () => {
  it('computes the FIT CRC (check value for "123456789")', () => {
    // CRC-16/ARC, which FIT uses, has check value 0xBB3D.
    expect(fitCrc(new TextEncoder().encode('123456789'))).toBe(0xbb3d);
  });

  it('writes a file the SDK accepts, with invalid markers for missing values', () => {
    const w = new FitWriter();
    w.define(0, 0, [
      { num: 0, type: FitType.enum },
      { num: 1, type: FitType.uint16 },
      { num: 4, type: FitType.uint32 },
    ]);
    w.write(0, [4, 255, null]);
    const { isFit, intact, messages, errors } = decode(w.finish());
    expect([isFit, intact, errors]).toEqual([true, true, []]);
    expect(messages.fileIdMesgs).toEqual([{ type: 'activity', manufacturer: 'development' }]);
  });

  it('writes strings NUL-terminated, cut to fit without splitting a character', () => {
    const w = new FitWriter();
    w.define(0, 0, [
      { num: 0, type: FitType.enum },
      { num: 8, type: fitString(8) },
    ]);
    w.write(0, [4, 'Café Ride']); // 10 bytes in UTF-8: cut to 7, "Café R"
    w.write(0, [4, 'ééééé']); // 2 bytes each: 3 fit in 7
    w.write(0, [4, null]);
    const { messages, errors } = decode(w.finish());
    expect(errors).toEqual([]);
    expect(messages.fileIdMesgs).toEqual([
      { type: 'activity', productName: 'Café R' },
      { type: 'activity', productName: 'ééé' },
      { type: 'activity' },
    ]);
    expect(() => fitString(1)).toThrow(RangeError);
    expect(() => fitString(256)).toThrow(RangeError);
  });

  it('refuses undefined local messages and wrong value counts', () => {
    const w = new FitWriter();
    expect(() => w.write(3, [1])).toThrow('Local message 3 has not been defined');
    w.define(0, 0, [{ num: 0, type: FitType.enum }]);
    expect(() => w.write(0, [1, 2])).toThrow(RangeError);
    expect(() => w.define(16, 0, [])).toThrow(RangeError);
  });
});

describe('encodeActivityFit, decoded by the Garmin FIT SDK', () => {
  const ride = sampleRide();
  const { isFit, intact, messages, errors } = decode(
    encodeActivityFit(ride, { utcOffsetMinutes: 60, softwareVersion: '1.2.3' }),
  );

  it('is a valid FIT file', () => {
    expect(isFit).toBe(true);
    expect(intact).toBe(true);
    expect(errors).toEqual([]);
  });

  it('is an indoor cycling activity', () => {
    expect(messages.fileIdMesgs).toEqual([
      expect.objectContaining({
        type: 'activity',
        manufacturer: 'development',
        timeCreated: new Date(T0),
      }),
    ]);
    expect(messages.sessionMesgs?.[0]).toMatchObject({
      sport: 'cycling',
      subSport: 'indoorCycling',
    });
  });

  it('names the app as the device that made it, under the development manufacturer', () => {
    // Never another company's manufacturer id: 255 is "development".
    expect(messages.fileIdMesgs?.[0]).toMatchObject({
      manufacturer: 'development',
      product: 0,
      productName: 'Trainer Overlay',
    });
    expect(messages.fileCreatorMesgs).toEqual([{ softwareVersion: 102 }]);
    expect(messages.deviceInfoMesgs).toEqual([
      {
        timestamp: new Date(T0),
        deviceIndex: 'creator',
        manufacturer: 'development',
        product: 0,
        softwareVersion: 1.02,
        productName: 'Trainer Overlay',
      },
    ]);
  });

  it('leaves the version out when it is not known', () => {
    const { messages } = decode(encodeActivityFit(ride));
    expect(messages.fileCreatorMesgs).toEqual([{}]);
    expect(messages.deviceInfoMesgs?.[0]).not.toHaveProperty('softwareVersion');
    expect(messages.deviceInfoMesgs?.[0]).toMatchObject({ productName: 'Trainer Overlay' });
  });

  it('turns version text into FIT software versions', () => {
    expect(fitSoftwareVersion('1.2.3')).toBe(102);
    expect(fitSoftwareVersion('v0.10.0-beta.1')).toBe(10);
    expect(fitSoftwareVersion('0.0.0')).toBe(0);
    expect(fitSoftwareVersion('655.34.0')).toBe(65534);
    expect(fitSoftwareVersion('655.35.0')).toBeUndefined(); // 0xffff is FIT's "invalid"
    expect(fitSoftwareVersion('1.100.0')).toBeUndefined();
    expect(fitSoftwareVersion('dev')).toBeUndefined();
    expect(fitSoftwareVersion(undefined)).toBeUndefined();
  });

  it('has one record per second ridden, with power, cadence and heart rate', () => {
    const records = messages.recordMesgs ?? [];
    expect(records).toHaveLength(60 + 15 + 15 + 30);
    expect(records[0]).toEqual({
      timestamp: new Date(T0),
      power: 150,
      cadence: 90,
      heartRate: 120,
    });
    // Without the strap: no heart rate field at all (not 255 or 0).
    expect(records.at(-1)).toEqual({ timestamp: new Date(T0 + 139_000), power: 100, cadence: 90 });
  });

  it('marks the pause with timer stop/start events', () => {
    expect(
      (messages.eventMesgs ?? []).map((e) => [
        (Number(e.timestamp) - T0) / 1000,
        e.event,
        e.eventType,
      ]),
    ).toEqual([
      [0, 'timer', 'start'],
      [75, 'timer', 'stopAll'],
      [95, 'timer', 'start'],
      [140, 'timer', 'stopAll'],
    ]);
  });

  it('has one lap per step with its times and averages', () => {
    const laps = messages.lapMesgs ?? [];
    expect(laps).toHaveLength(3);
    expect(laps[0]).toMatchObject({
      messageIndex: 0,
      startTime: new Date(T0),
      timestamp: new Date(T0 + 60_000),
      totalElapsedTime: 60,
      totalTimerTime: 60,
      avgPower: 150,
      maxPower: 150,
      avgHeartRate: 120,
      avgCadence: 90,
      sport: 'cycling',
    });
    // The paused lap: 50 s on the clock, 30 s ridden.
    expect(laps[1]).toMatchObject({
      totalElapsedTime: 50,
      totalTimerTime: 30,
      avgPower: 250,
      avgHeartRate: 155,
      maxHeartRate: 160,
    });
    // No heart rate in the last lap: the field is absent.
    expect(laps[2]).not.toHaveProperty('avgHeartRate');
  });

  it('sums up the session and the activity', () => {
    expect(messages.sessionMesgs?.[0]).toMatchObject({
      startTime: new Date(T0),
      timestamp: new Date(T0 + 140_000),
      totalElapsedTime: 140,
      totalTimerTime: 120,
      numLaps: 3,
      firstLapIndex: 0,
      maxPower: 250,
      // (60×150 + 30×250 + 30×100) / 120 records
      avgPower: Math.round((60 * 150 + 30 * 250 + 30 * 100) / 120),
    });
    expect(messages.activityMesgs).toEqual([
      expect.objectContaining({
        timestamp: new Date(T0 + 140_000),
        totalTimerTime: 120,
        numSessions: 1,
        type: 'manual',
        event: 'activity',
        eventType: 'stop',
        // Local time: one hour ahead of UTC.
        localTimestamp: Math.floor((T0 + 140_000) / 1000) - 631_065_600 + 3600,
      }),
    ]);
  });
});

describe('encodeActivityFit with virtual speed', () => {
  const ride = sampleRide();
  const { messages, errors } = decode(
    encodeActivityFit(ride, { virtualSpeed: { riderMassKg: 75 } }),
  );
  const records = messages.recordMesgs ?? [];
  // Decoded fields are optional in the SDK's types: a missing one becomes NaN and fails.
  const num = (v: number | undefined) => v ?? Number.NaN;
  const speed = records.map((r) => num(r.speed));
  const distance = records.map((r) => num(r.distance));
  const laps = (messages.lapMesgs ?? []).map((lap) => ({
    distance: num(lap.totalDistance),
    avgSpeed: num(lap.avgSpeed),
    maxSpeed: num(lap.maxSpeed),
  }));
  const session = messages.sessionMesgs?.[0];

  it('writes speed and a rising distance on every record', () => {
    expect(errors).toEqual([]);
    expect(records).toHaveLength(120);
    speed.forEach((v) => expect(v).toBeGreaterThan(0));
    distance.slice(1).forEach((d, i) => expect(d).toBeGreaterThan(distance[i]!));
    // 60 s at 150 W from standing: close to its ~30 km/h steady speed.
    expect(speed[59]! * 3.6).toBeGreaterThan(25);
    expect(speed[59]! * 3.6).toBeLessThan(31);
  });

  it('restarts from standing after the pause', () => {
    // Record 75 is the first after the 20 s pause.
    expect(speed[75]!).toBeLessThan(speed[74]! / 2);
    expect(distance[75]! - distance[74]!).toBeLessThan(5);
  });

  it('adds up distance by lap and for the session, with average and max speed', () => {
    const last = distance.at(-1)!;
    expect(num(session?.totalDistance)).toBeCloseTo(last, 1);
    expect(laps.reduce((sum, lap) => sum + lap.distance, 0)).toBeCloseTo(last, 1);
    // Average speed is distance over riding time (120 s), pauses excluded.
    expect(num(session?.avgSpeed)).toBeCloseTo(last / 120, 2);
    expect(num(session?.maxSpeed)).toBeCloseTo(Math.max(...speed), 2);
    // The paused lap: 30 s ridden.
    expect(laps[1]!.avgSpeed).toBeCloseTo(laps[1]!.distance / 30, 2);
    for (const lap of laps) expect(lap.maxSpeed).toBeGreaterThanOrEqual(lap.avgSpeed);
  });

  it('writes no speed or distance without a rider weight', () => {
    const plain = decode(encodeActivityFit(ride));
    expect(plain.messages.recordMesgs?.[0]).not.toHaveProperty('speed');
    expect(plain.messages.recordMesgs?.[0]).not.toHaveProperty('distance');
    expect(plain.messages.sessionMesgs?.[0]).not.toHaveProperty('totalDistance');
  });
});
