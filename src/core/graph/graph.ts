/**
 * Pure geometry for the workout graph: power zones, the profile shapes and
 * the live power trace, in workout units (seconds, FTP fractions). The
 * renderer only maps these to pixels with {@link GraphScale} and paints them.
 */
import type { Workout } from '../workout/types';

/** Power zones as fractions of FTP (Coggan): Z1 < 55 %, … Z6 > 120 %. */
export type PowerZone = 1 | 2 | 3 | 4 | 5 | 6;

/** Upper bound (exclusive) of zones 1–5, as FTP fractions. */
const ZONE_TOPS = [0.55, 0.76, 0.91, 1.06, 1.21] as const;

export function powerZone(ftpFraction: number): PowerZone {
  const index = ZONE_TOPS.findIndex((top) => ftpFraction < top);
  return (index === -1 ? 6 : index + 1) as PowerZone;
}

/** One step of the profile, in workout units. */
export type ProfileBlock =
  | {
      kind: 'power';
      startSec: number;
      endSec: number;
      /** FTP fraction at the start and end (equal for a steady step). */
      from: number;
      to: number;
      /** Zone of the step's average intensity, for the colour. */
      zone: PowerZone;
    }
  | { kind: 'heartRate'; startSec: number; endSec: number }
  | { kind: 'free'; startSec: number; endSec: number };

/**
 * An in-ride intensity change (#70): power from `fromSec` on is drawn at
 * `intensity` × the plan. What was ridden before stays as planned.
 */
export interface ProfileIntensity {
  intensity: number;
  fromSec: number;
}

/**
 * The workout as blocks; zero-length steps are left out. With `adjust`,
 * power blocks from `adjust.fromSec` on are scaled by its intensity, and a
 * block that straddles that point is split there.
 */
export function profileBlocks(workout: Workout, adjust?: ProfileIntensity): ProfileBlock[] {
  const blocks = planBlocks(workout);
  if (!adjust || adjust.intensity === 1) return blocks;
  return blocks.flatMap((block) => scaleBlock(block, adjust));
}

function powerBlock(startSec: number, endSec: number, from: number, to: number): ProfileBlock {
  return { kind: 'power', startSec, endSec, from, to, zone: powerZone((from + to) / 2) };
}

function scaleBlock(block: ProfileBlock, { intensity, fromSec }: ProfileIntensity): ProfileBlock[] {
  if (block.kind !== 'power' || block.endSec <= fromSec) return [block];
  const { startSec, endSec, from, to } = block;
  if (startSec >= fromSec) return [powerBlock(startSec, endSec, from * intensity, to * intensity)];
  // Split at fromSec: the planned part, then the scaled rest.
  const at = from + ((to - from) * (fromSec - startSec)) / (endSec - startSec);
  return [
    powerBlock(startSec, fromSec, from, at),
    powerBlock(fromSec, endSec, at * intensity, to * intensity),
  ];
}

function planBlocks(workout: Workout): ProfileBlock[] {
  const blocks: ProfileBlock[] = [];
  let start = 0;
  for (const step of workout.steps) {
    const end = start + step.durationSec;
    if (step.durationSec > 0) {
      const { target } = step;
      switch (target.kind) {
        case 'power':
          blocks.push({
            kind: 'power',
            startSec: start,
            endSec: end,
            from: target.ftpFraction,
            to: target.ftpFraction,
            zone: powerZone(target.ftpFraction),
          });
          break;
        case 'powerRamp':
          blocks.push({
            kind: 'power',
            startSec: start,
            endSec: end,
            from: target.from,
            to: target.to,
            zone: powerZone((target.from + target.to) / 2),
          });
          break;
        case 'heartRate':
          blocks.push({ kind: 'heartRate', startSec: start, endSec: end });
          break;
        case 'free':
          blocks.push({ kind: 'free', startSec: start, endSec: end });
          break;
      }
    }
    start = end;
  }
  return blocks;
}

/** Height (FTP fraction) at which HR and free-ride blocks are drawn. */
export const NON_POWER_BLOCK_HEIGHT = 0.5;

export interface GraphScale {
  /** Seconds → x pixel. */
  x(sec: number): number;
  /** FTP fraction → y pixel (0 at the bottom edge). */
  y(ftpFraction: number): number;
  /** The FTP fraction at the top edge. */
  maxFraction: number;
}

/**
 * Map workout units to a `width` × `height` pixel box. The y axis runs to
 * 10 % above the hardest target (after any intensity `adjust`), and at least to 120 % FTP so live power
 * above target stays on the graph.
 */
export function graphScale(
  workout: Workout,
  size: { width: number; height: number },
  adjust?: ProfileIntensity,
): GraphScale {
  const totalSec = workout.steps.reduce((sum, s) => sum + s.durationSec, 0);
  let peak = 0;
  for (const block of profileBlocks(workout, adjust)) {
    if (block.kind === 'power') peak = Math.max(peak, block.from, block.to);
  }
  const maxFraction = Math.max(1.2, peak * 1.1);
  const { width, height } = size;
  return {
    x: (sec) => (totalSec > 0 ? (sec / totalSec) * width : 0),
    y: (fraction) => height - (Math.max(0, fraction) / maxFraction) * height,
    maxFraction,
  };
}

/**
 * Where `bpm` sits between resting HR (0, the bottom of the graph) and max HR
 * (1, the top), clamped to that range. The HR line uses its own scale because
 * the graph's height is % FTP.
 */
export function heartRateFraction(bpm: number, restingHr: number, maxHr: number): number {
  if (!(maxHr > restingHr)) return 0;
  return Math.min(1, Math.max(0, (bpm - restingHr) / (maxHr - restingHr)));
}

/**
 * A live value (power, heart rate) recorded against workout position, one
 * value per whole second of the timeline. Riding a section again (after
 * skipping back) replaces it.
 */
export class TimelineTrace {
  private readonly values: (number | undefined)[] = [];

  /** Record `value` at `positionSec` into the workout. */
  add(positionSec: number, value: number): void {
    if (!(positionSec >= 0) || !Number.isFinite(value)) return;
    this.values[Math.floor(positionSec)] = value;
  }

  clear(): void {
    this.values.length = 0;
  }

  /** Recorded seconds, as `[positionSec, watts]` pairs in order. */
  points(): [number, number][] {
    const out: [number, number][] = [];
    this.values.forEach((w, sec) => {
      if (w !== undefined) out.push([sec, w]);
    });
    return out;
  }

  /**
   * The trace as polylines of `[sec, watts]` points, ready to draw. When the
   * workout has more seconds than `columns` (e.g. the graph's pixel width),
   * seconds are averaged into equal slices so drawing cost depends on the
   * width, not the workout length. A line breaks where data is missing
   * (a section skipped over), not between neighbouring points.
   */
  segments(totalSec: number, columns: number): [number, number][][] {
    const n = Math.floor(columns);
    if (!(totalSec > 0) || n < 1) return [];

    let points: [number, number][];
    let gap: number;
    if (totalSec <= n) {
      points = this.points().filter(([sec]) => sec < totalSec);
      gap = 1;
    } else {
      const slice = totalSec / n;
      const sums = new Array<number>(n).fill(0);
      const counts = new Array<number>(n).fill(0);
      this.values.forEach((w, sec) => {
        if (w === undefined || sec >= totalSec) return;
        const col = Math.min(n - 1, Math.floor(sec / slice));
        sums[col]! += w;
        counts[col]! += 1;
      });
      points = [];
      sums.forEach((sum, i) => {
        // Plot each slice at its middle.
        if (counts[i]! > 0) points.push([(i + 0.5) * slice, sum / counts[i]!]);
      });
      gap = slice;
    }

    const segments: [number, number][][] = [];
    let current: [number, number][] = [];
    for (const point of points) {
      const last = current.at(-1);
      // Allow a little slack: a missed sample shouldn't break the line.
      if (last && point[0] - last[0] > gap * 2.5) {
        segments.push(current);
        current = [];
      }
      current.push(point);
    }
    if (current.length > 0) segments.push(current);
    return segments;
  }
}
