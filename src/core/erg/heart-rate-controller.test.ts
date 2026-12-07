import { describe, expect, it } from 'vitest';
import {
  HeartRateController,
  type HeartRateControllerOptions,
  type HeartRateControlStatus,
} from './heart-rate-controller';
import { SimulatedHeart, type SimulatedHeartOptions } from './simulated-heart';

/** A deterministic ±`amplitude` bpm jitter, like a strap's beat-to-beat noise. */
function jitter(amplitude: number): (t: number) => number {
  let seed = 12345;
  return () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return Math.round(((seed / 2 ** 31) * 2 - 1) * amplitude);
  };
}

interface Run {
  bpm: number[];
  watts: number[];
  status: HeartRateControlStatus[];
}

/** Ride `seconds` at 1 Hz with the controller driving a simulated heart. */
function ride(
  seconds: number,
  targetBpm: number,
  controller: Partial<HeartRateControllerOptions> = {},
  heart: SimulatedHeartOptions = {},
  noise = 0,
): Run {
  const sim = new SimulatedHeart(heart);
  const c = new HeartRateController({
    minWatts: 80,
    maxWatts: 170,
    initialWatts: 100,
    ...controller,
  });
  const noisy = jitter(noise);
  const run: Run = { bpm: [], watts: [], status: [] };
  for (let t = 0; t < seconds; t++) {
    const bpm = Math.round(sim.heartRateBpm) + (noise ? noisy(t) : 0);
    const out = c.update({ timeSec: t, heartRateBpm: bpm, targetBpm });
    sim.step(out.watts, 1);
    run.bpm.push(bpm);
    run.watts.push(out.watts);
    run.status.push(out.status);
  }
  return run;
}

const maxStepChange = (watts: number[]) =>
  Math.max(...watts.slice(1).map((w, i) => Math.abs(w - watts[i]!)));

describe('HeartRateController against a simulated heart', () => {
  it('raises power until heart rate settles at the target, without overshooting', () => {
    const run = ride(1200, 130, {}, { initialBpm: 100 });
    expect(Math.max(...run.bpm)).toBeLessThanOrEqual(133);
    // Settled after 5 minutes.
    for (const bpm of run.bpm.slice(300)) expect(Math.abs(bpm - 130)).toBeLessThanOrEqual(2);
    // 130 bpm needs ~156 W from this heart.
    expect(run.watts.at(-1)).toBeGreaterThan(150);
    expect(run.watts.at(-1)).toBeLessThan(162);
  });

  it('lowers power when heart rate starts above the target', () => {
    const run = ride(1200, 120, { initialWatts: 150 }, { initialBpm: 128 });
    expect(Math.min(...run.bpm)).toBeGreaterThanOrEqual(110);
    for (const bpm of run.bpm.slice(400)) expect(Math.abs(bpm - 120)).toBeLessThanOrEqual(2);
  });

  it('changes power gradually: at most 0.5 W/s up and 1 W/s down in normal control', () => {
    const up = ride(600, 140, {}, { initialBpm: 90 });
    expect(maxStepChange(up.watts)).toBeLessThanOrEqual(1);
    // 30 W a minute at most.
    for (let t = 60; t < up.watts.length; t++) {
      expect(up.watts[t]! - up.watts[t - 60]!).toBeLessThanOrEqual(31);
    }
  });

  it('works with a slow or a fast heart', () => {
    const slow = ride(1500, 130, {}, { initialBpm: 100, timeConstantSec: 60, delaySec: 15 });
    expect(Math.max(...slow.bpm)).toBeLessThanOrEqual(134);
    for (const bpm of slow.bpm.slice(600)) expect(Math.abs(bpm - 130)).toBeLessThanOrEqual(2);

    const fast = ride(
      900,
      130,
      {},
      { initialBpm: 100, timeConstantSec: 25, delaySec: 5, bpmPerWatt: 0.6 },
    );
    expect(Math.max(...fast.bpm)).toBeLessThanOrEqual(132);
    for (const bpm of fast.bpm.slice(300)) expect(Math.abs(bpm - 130)).toBeLessThanOrEqual(2);
  });

  it('follows cardiac drift down by lowering power', () => {
    const run = ride(1800, 135, { initialWatts: 120 }, { initialBpm: 110, driftBpmPerMin: 0.3 });
    for (const bpm of run.bpm.slice(400)) expect(Math.abs(bpm - 135)).toBeLessThanOrEqual(2);
    expect(run.watts.at(-1)!).toBeLessThan(run.watts[600]! - 5);
  });

  it('does not hunt on a noisy strap', () => {
    const run = ride(1200, 130, {}, { initialBpm: 100 }, 2);
    const settled = run.watts.slice(600);
    expect(Math.max(...settled) - Math.min(...settled)).toBeLessThanOrEqual(10);
  });
});

describe('HeartRateController safety', () => {
  it('starts at the initial power, clamped into the range', () => {
    expect(new HeartRateController({ minWatts: 80, maxWatts: 170, initialWatts: 120 }).watts).toBe(
      120,
    );
    expect(new HeartRateController({ minWatts: 80, maxWatts: 170, initialWatts: 300 }).watts).toBe(
      170,
    );
    expect(new HeartRateController({ minWatts: 80, maxWatts: 170, initialWatts: 0 }).watts).toBe(
      80,
    );
  });

  it('never leaves the power range', () => {
    // Target out of reach both ways.
    const high = ride(900, 190, {}, { initialBpm: 100 });
    expect(Math.max(...high.watts)).toBe(170);
    const low = ride(900, 70, {}, { initialBpm: 100 });
    expect(Math.min(...low.watts)).toBe(80);
  });

  it('drops power quickly while heart rate is well above the target', () => {
    const c = new HeartRateController({ minWatts: 80, maxWatts: 200, initialWatts: 180 });
    c.update({ timeSec: 0, heartRateBpm: 150, targetBpm: 140 });
    const out = c.update({ timeSec: 5, heartRateBpm: 150, targetBpm: 140 });
    expect(out.status).toBe('tooHigh');
    expect(out.watts).toBe(165); // 3 W/s for 5 s
    // Just inside the margin: normal control, at most 1 W/s.
    const near = c.update({ timeSec: 10, heartRateBpm: 147, targetBpm: 140 });
    expect(near.status).toBe('tracking');
    expect(near.watts).toBeGreaterThanOrEqual(160);
  });

  it('holds the last power without heart rate, and says so', () => {
    const c = new HeartRateController({ minWatts: 80, maxWatts: 200, initialWatts: 100 });
    c.update({ timeSec: 0, heartRateBpm: 100, targetBpm: 140 });
    const before = c.update({ timeSec: 10, heartRateBpm: 100, targetBpm: 140 }).watts;
    expect(before).toBeGreaterThan(100);
    for (let t = 11; t < 120; t++) {
      expect(c.update({ timeSec: t, heartRateBpm: null, targetBpm: 140 })).toEqual({
        watts: before,
        status: 'noHeartRate',
      });
    }
    // Back: control resumes from the held power.
    const back = c.update({ timeSec: 120, heartRateBpm: 100, targetBpm: 140 });
    expect(back.status).toBe('tracking');
    expect(back.watts).toBe(before);
  });

  it('treats 0 bpm as no heart rate', () => {
    const c = new HeartRateController({ minWatts: 80, maxWatts: 200, initialWatts: 100 });
    expect(c.update({ timeSec: 0, heartRateBpm: 0, targetBpm: 140 }).status).toBe('noHeartRate');
  });

  it('does not count a long gap (a pause) as time to move power', () => {
    const c = new HeartRateController({ minWatts: 80, maxWatts: 200, initialWatts: 100 });
    c.update({ timeSec: 0, heartRateBpm: 100, targetBpm: 140 });
    c.suspend();
    expect(c.update({ timeSec: 600, heartRateBpm: 100, targetBpm: 140 }).watts).toBe(100);
    expect(c.update({ timeSec: 601, heartRateBpm: 100, targetBpm: 140 }).watts).toBe(101);
  });

  it('clamps the power when the range changes', () => {
    const c = new HeartRateController({ minWatts: 80, maxWatts: 200, initialWatts: 180 });
    c.setRange(60, 150);
    expect(c.watts).toBe(150);
  });

  it('rejects a bad range', () => {
    expect(
      () => new HeartRateController({ minWatts: 100, maxWatts: 50, initialWatts: 80 }),
    ).toThrow(RangeError);
    expect(() => new HeartRateController({ minWatts: -1, maxWatts: 50, initialWatts: 80 })).toThrow(
      RangeError,
    );
  });
});

describe('SimulatedHeart', () => {
  it('lags power: ~63 % of the way after the delay plus one time constant', () => {
    const heart = new SimulatedHeart({
      restingBpm: 60,
      bpmPerWatt: 0.5,
      timeConstantSec: 40,
      delaySec: 8,
    });
    for (let t = 0; t < 8; t++) heart.step(200, 1);
    expect(heart.heartRateBpm).toBeCloseTo(60, 0);
    for (let t = 0; t < 40; t++) heart.step(200, 1);
    expect(heart.heartRateBpm).toBeGreaterThan(60 + 100 * 0.6);
    expect(heart.heartRateBpm).toBeLessThan(60 + 100 * 0.67);
  });

  it('starts steady at its initial heart rate', () => {
    const heart = new SimulatedHeart({ initialBpm: 120 });
    for (let t = 0; t < 5; t++) heart.step(0, 1);
    expect(heart.heartRateBpm).toBeCloseTo(120, 5);
  });
});
