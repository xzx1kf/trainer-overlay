import { describe, expect, it } from 'vitest';
import type { PlayerState } from '../player/player';
import { RideRecorder, type RecorderInput } from './ride-recorder';

const T0 = Date.UTC(2026, 11, 3, 18, 0, 0); // a whole second

/** Feed the recorder 4 times a second, like the ride tick. */
function feed(
  recorder: RideRecorder,
  fromSec: number,
  toSec: number,
  input: Omit<RecorderInput, 'wallTimeMs'>,
) {
  for (let ms = fromSec * 1000; ms < toSec * 1000; ms += 250) {
    recorder.update({ ...input, wallTimeMs: T0 + ms });
  }
}

const running = (stepIndex: number, powerW = 200): Omit<RecorderInput, 'wallTimeMs'> => ({
  state: 'running' as PlayerState,
  stepIndex,
  data: { powerW, cadenceRpm: 90, heartRateBpm: 140 },
  targetPowerW: 200,
});

describe('RideRecorder', () => {
  it('records nothing until the ride runs', () => {
    const r = new RideRecorder('W');
    r.update({ wallTimeMs: T0, state: 'idle', stepIndex: null, data: null });
    expect(r.started).toBe(false);
    expect(r.finish(T0 + 1000)).toBeNull();
  });

  it('takes one sample per second, on whole seconds, with what is known', () => {
    const r = new RideRecorder('W');
    feed(r, 0, 3, running(0));
    r.update({
      wallTimeMs: T0 + 3000,
      state: 'running',
      stepIndex: 0,
      data: { powerW: 150 }, // no strap, no cadence
    });
    const ride = r.finish(T0 + 3500)!;
    expect(ride.samples.map((s) => s.timeMs - T0)).toEqual([0, 1000, 2000, 3000]);
    expect(ride.samples[0]).toEqual({
      timeMs: T0,
      powerW: 200,
      cadenceRpm: 90,
      heartRateBpm: 140,
      targetPowerW: 200,
    });
    expect(ride.samples[3]).toEqual({ timeMs: T0 + 3000, powerW: 150 });
  });

  it('waits within a second for data instead of recording an empty sample', () => {
    const r = new RideRecorder('W');
    // The ride starts before the trainer's first sample arrives…
    r.update({ wallTimeMs: T0, state: 'running', stepIndex: 0, data: null });
    r.update({ wallTimeMs: T0 + 250, state: 'running', stepIndex: 0, data: {} });
    // …which comes later in the same second.
    r.update({ wallTimeMs: T0 + 600, state: 'running', stepIndex: 0, data: { powerW: 120 } });
    // A second with no data at all is simply missing.
    r.update({ wallTimeMs: T0 + 1500, state: 'running', stepIndex: 0, data: null });
    r.update({ wallTimeMs: T0 + 2100, state: 'running', stepIndex: 0, data: { powerW: 130 } });
    const ride = r.finish(T0 + 3000)!;
    expect(ride.samples).toEqual([
      { timeMs: T0, powerW: 120 },
      { timeMs: T0 + 2000, powerW: 130 },
    ]);
    expect(ride.startMs).toBe(T0);
  });

  it('starts a lap at each step and ends the last at the finish', () => {
    const r = new RideRecorder('W');
    feed(r, 0, 10, running(0));
    feed(r, 10, 25, running(1));
    r.update({ wallTimeMs: T0 + 25_000, state: 'finished', stepIndex: null, data: null });
    const ride = r.finish(T0 + 99_000)!; // already finished: same result
    expect(ride.laps).toEqual([
      { startMs: T0, endMs: T0 + 10_000, timerMs: 10_000, stepIndex: 0 },
      { startMs: T0 + 10_000, endMs: T0 + 25_000, timerMs: 15_000, stepIndex: 1 },
    ]);
    expect(ride.endMs).toBe(T0 + 25_000);
    expect(ride.timerMs).toBe(25_000);
  });

  it('a skip ends the lap early; skipping back starts a new lap for that step', () => {
    const r = new RideRecorder('W');
    feed(r, 0, 5, running(0));
    feed(r, 5, 8, running(1));
    feed(r, 8, 12, running(0));
    const ride = r.finish(T0 + 12_000)!;
    expect(ride.laps.map((l) => [l.stepIndex, (l.endMs - l.startMs) / 1000])).toEqual([
      [0, 5],
      [1, 3],
      [0, 4],
    ]);
  });

  it('records pauses as timer stop/start and leaves them out of timer time', () => {
    const r = new RideRecorder('W');
    feed(r, 0, 10, running(0));
    feed(r, 10, 40, { state: 'paused', stepIndex: 0, data: { powerW: 0 } });
    feed(r, 40, 50, running(0));
    const ride = r.finish(T0 + 50_000)!;
    expect(ride.events).toEqual([
      { timeMs: T0, type: 'start' },
      { timeMs: T0 + 10_000, type: 'stop' },
      { timeMs: T0 + 40_000, type: 'start' },
      { timeMs: T0 + 50_000, type: 'stop' },
    ]);
    expect(ride.timerMs).toBe(20_000);
    expect(ride.endMs - ride.startMs).toBe(50_000);
    expect(ride.laps[0]!.timerMs).toBe(20_000);
    // No samples while paused.
    expect(ride.samples.some((s) => s.timeMs >= T0 + 10_000 && s.timeMs < T0 + 40_000)).toBe(false);
  });

  it('ignores updates after finishing', () => {
    const r = new RideRecorder('W');
    feed(r, 0, 2, running(0));
    const ride = r.finish(T0 + 2000)!;
    feed(r, 2, 5, running(1));
    expect(r.finish(T0 + 5000)).toBe(ride);
    expect(ride.samples).toHaveLength(2);
    expect(r.finished).toBe(true);
  });
});
