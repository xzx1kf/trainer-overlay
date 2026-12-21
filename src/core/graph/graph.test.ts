import { describe, expect, it } from 'vitest';
import type { Workout } from '../workout/types';
import { graphScale, heartRateFraction, powerZone, profileBlocks, TimelineTrace } from './graph';

describe('powerZone', () => {
  it.each([
    [0, 1],
    [0.549, 1],
    [0.55, 2],
    [0.75, 2],
    [0.76, 3],
    [0.9, 3],
    [0.91, 4],
    [1.05, 4],
    [1.06, 5],
    [1.2, 5],
    [1.21, 6],
    [3, 6],
  ])('%s FTP is zone %s', (fraction, zone) => {
    expect(powerZone(fraction)).toBe(zone);
  });
});

const workout: Workout = {
  name: 'Mixed',
  steps: [
    { durationSec: 600, target: { kind: 'powerRamp', from: 0.5, to: 0.75 } },
    { durationSec: 300, target: { kind: 'power', ftpFraction: 1.1 } },
    { durationSec: 0, target: { kind: 'power', ftpFraction: 3 } },
    { durationSec: 120, target: { kind: 'heartRate', bpm: 130 } },
    { durationSec: 180, target: { kind: 'free' } },
  ],
};

describe('profileBlocks', () => {
  it('lays steps end to end, skipping zero-length ones', () => {
    expect(profileBlocks(workout)).toEqual([
      { kind: 'power', startSec: 0, endSec: 600, from: 0.5, to: 0.75, zone: 2 },
      { kind: 'power', startSec: 600, endSec: 900, from: 1.1, to: 1.1, zone: 5 },
      { kind: 'heartRate', startSec: 900, endSec: 1020 },
      { kind: 'free', startSec: 1020, endSec: 1200 },
    ]);
  });

  it('handles an empty workout', () => {
    expect(profileBlocks({ name: 'Empty', steps: [] })).toEqual([]);
  });
});

describe('profileBlocks with an intensity change (#70)', () => {
  /** The power blocks' [startSec, endSec, from, to, zone], rounded for comparing. */
  const power = (blocks: ReturnType<typeof profileBlocks>) =>
    blocks.flatMap((b) =>
      b.kind === 'power'
        ? [[b.startSec, b.endSec, +b.from.toFixed(4), +b.to.toFixed(4), b.zone]]
        : [],
    );

  it('scales power from fromSec on, splitting the block it falls in', () => {
    const blocks = profileBlocks(workout, { intensity: 1.1, fromSec: 300 });
    expect(power(blocks)).toEqual([
      [0, 300, 0.5, 0.625, 2],
      [300, 600, 0.6875, 0.825, 2],
      [600, 900, 1.21, 1.21, 6],
    ]);
    // HR and free-ride blocks are left alone.
    expect(blocks.slice(3)).toEqual(profileBlocks(workout).slice(2));
  });

  it('leaves blocks ridden before fromSec as planned', () => {
    const blocks = profileBlocks(workout, { intensity: 0.9, fromSec: 600 });
    expect(blocks[0]).toEqual(profileBlocks(workout)[0]);
    expect(power(blocks)[1]).toEqual([600, 900, 0.99, 0.99, 4]);
  });

  it('is the plan at 100 %', () => {
    expect(profileBlocks(workout, { intensity: 1, fromSec: 300 })).toEqual(profileBlocks(workout));
  });

  it('raises the graph scale to fit a harder rest of the workout', () => {
    const size = { width: 10, height: 10 };
    const plain = graphScale(workout, size).maxFraction;
    expect(graphScale(workout, size, { intensity: 1.2, fromSec: 0 }).maxFraction).toBeCloseTo(
      plain * 1.2,
    );
  });
});

describe('graphScale', () => {
  it('maps the whole workout to the width and FTP fractions to height', () => {
    const s = graphScale(workout, { width: 400, height: 100 });
    expect(s.maxFraction).toBeCloseTo(1.21); // 1.1 × 1.1
    expect(s.x(0)).toBe(0);
    expect(s.x(600)).toBe(200);
    expect(s.x(1200)).toBe(400);
    expect(s.y(0)).toBe(100);
    expect(s.y(s.maxFraction)).toBeCloseTo(0);
  });

  it('runs to at least 120 % FTP for easy workouts', () => {
    const easy: Workout = {
      name: 'Easy',
      steps: [{ durationSec: 60, target: { kind: 'power', ftpFraction: 0.5 } }],
    };
    expect(graphScale(easy, { width: 10, height: 10 }).maxFraction).toBe(1.2);
  });

  it('clamps negative values to the bottom and survives an empty workout', () => {
    const s = graphScale({ name: 'Empty', steps: [] }, { width: 10, height: 10 });
    expect(s.x(5)).toBe(0);
    expect(s.y(-1)).toBe(10);
  });
});

describe('TimelineTrace', () => {
  it('keeps one value per whole second, the latest winning', () => {
    const t = new TimelineTrace();
    t.add(0.2, 100);
    t.add(0.7, 110);
    t.add(1.1, 120);
    expect(t.points()).toEqual([
      [0, 110],
      [1, 120],
    ]);
  });

  it('ignores negative positions and non-finite watts', () => {
    const t = new TimelineTrace();
    t.add(-1, 100);
    t.add(Number.NaN, 100);
    t.add(2, Number.POSITIVE_INFINITY);
    expect(t.points()).toEqual([]);
  });

  it('clears', () => {
    const t = new TimelineTrace();
    t.add(1, 100);
    t.clear();
    expect(t.points()).toEqual([]);
  });

  describe('segments', () => {
    it('uses per-second points when they fit the width', () => {
      const t = new TimelineTrace();
      [0, 1, 2].forEach((s) => t.add(s, 100 + s));
      expect(t.segments(60, 300)).toEqual([
        [
          [0, 100],
          [1, 101],
          [2, 102],
        ],
      ]);
    });

    it('averages into slices when there are more seconds than columns', () => {
      const t = new TimelineTrace();
      for (let s = 0; s < 40; s++) t.add(s, s < 10 ? 100 : 200);
      // 100 s over 10 columns: 10 s slices, plotted at their middles.
      expect(t.segments(100, 10)).toEqual([
        [
          [5, 100],
          [15, 200],
          [25, 200],
          [35, 200],
        ],
      ]);
    });

    it('breaks the line over a skipped section but not a missed sample', () => {
      const t = new TimelineTrace();
      [0, 1, 3, 4, 20, 21].forEach((s) => t.add(s, 150));
      const segs = t.segments(60, 300);
      expect(segs.map((seg) => seg.map(([s]) => s))).toEqual([
        [0, 1, 3, 4],
        [20, 21],
      ]);
    });

    it('drops points past the end and handles degenerate sizes', () => {
      const t = new TimelineTrace();
      t.add(5, 100);
      t.add(70, 100);
      expect(t.segments(60, 300)).toEqual([[[5, 100]]]);
      expect(t.segments(0, 300)).toEqual([]);
      expect(t.segments(60, 0)).toEqual([]);
    });
  });
});

describe('heartRateFraction', () => {
  it('maps resting HR to the bottom and max HR to the top', () => {
    expect(heartRateFraction(50, 50, 170)).toBe(0);
    expect(heartRateFraction(110, 50, 170)).toBe(0.5);
    expect(heartRateFraction(170, 50, 170)).toBe(1);
  });

  it('clamps values outside the range to the edges', () => {
    expect(heartRateFraction(40, 50, 170)).toBe(0);
    expect(heartRateFraction(190, 50, 170)).toBe(1);
  });

  it('is 0 for a range that makes no sense', () => {
    expect(heartRateFraction(100, 170, 50)).toBe(0);
    expect(heartRateFraction(100, 60, 60)).toBe(0);
  });
});
