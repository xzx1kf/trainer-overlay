import { useEffect, useMemo, useRef, useState } from 'react';
import {
  OVERLAY_THEME_SPECS,
  graphScale,
  heartRateFraction,
  NON_POWER_BLOCK_HEIGHT,
  profileBlocks,
  type OverlayThemeSpec,
  type ProfileIntensity,
  type TimelineTrace,
  type PowerZone,
  type Workout,
} from '../../../core';

/** Zone colours: grey, blue, green, yellow, orange, red. */
export const ZONE_COLOURS: Record<PowerZone, string> = {
  1: '#8a8f98',
  2: '#3b82f6',
  3: '#22c55e',
  4: '#eab308',
  5: '#f97316',
  6: '#ef4444',
};
export const HR_COLOUR = '#c084fc';
export const FREE_COLOUR = '#9ca3af';
const TRACE_COLOUR = '#ffffff';
/** Bright red, drawn over a dark outline so it stays distinct from the red Z6 blocks. */
const HR_LINE_COLOUR = '#ff2d55';
const HR_LINE_OUTLINE = 'rgba(0, 0, 0, 0.75)';

type Point = [number, number];

/** Stroke each segment as a polyline; a lone point becomes a short dash. */
function strokeSegments(
  ctx: CanvasRenderingContext2D,
  segments: Point[][],
  toPixel: (point: Point) => Point,
  style: { colour: string; width: number },
) {
  ctx.strokeStyle = style.colour;
  ctx.lineWidth = style.width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const segment of segments) {
    ctx.beginPath();
    segment.forEach((point, i) => {
      const [px, py] = toPixel(point);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    if (segment.length === 1) {
      const [px, py] = toPixel(segment[0]!);
      ctx.lineTo(px + 1, py);
    }
    ctx.stroke();
  }
}

export interface WorkoutGraphProps {
  workout: Workout;
  /** Needed to plot the power trace (watts → FTP fraction). */
  ftp: number;
  /** Where the rider is, in workout seconds; `null` hides the cursor. */
  positionSec?: number | null;
  /** Live power by workout position. */
  trace?: TimelineTrace;
  /** Live heart rate by workout position, drawn as a red line. */
  hrTrace?: TimelineTrace;
  /** The HR line's scale: resting HR at the bottom, max HR at the top. */
  hrRange?: { restingHr: number; maxHr: number };
  /** Bump to redraw after a trace changed (they are mutated in place). */
  traceVersion?: number;
  /** Line widths from the overlay theme (#46). Default: Classic. */
  lines?: OverlayThemeSpec['graph'];
  /** In-ride intensity (#70): power from `fromSec` on is drawn scaled. */
  adjust?: ProfileIntensity;
  /** Paint the blocks fully opaque, for text on top of them (main window). */
  solid?: boolean;
  className?: string;
}

/**
 * The workout profile coloured by power zone, with the live power trace, the
 * heart-rate line (on its own resting-to-max scale) and a progress cursor on top. Drawn on a canvas: the profile is painted once
 * per size/workout into an offscreen layer, so each live update only copies
 * that layer and draws the trace and cursor.
 */
export function WorkoutGraph({
  workout,
  ftp,
  positionSec = null,
  trace,
  hrTrace,
  hrRange,
  traceVersion = 0,
  lines = OVERLAY_THEME_SPECS.classic.graph,
  adjust,
  solid = false,
  className,
}: WorkoutGraphProps) {
  // Primitives, so a new `adjust` object with the same values doesn't repaint.
  const intensity = adjust?.intensity ?? 1;
  const fromSec = intensity === 1 ? 0 : (adjust?.fromSec ?? 0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, dpr: 1 });

  // Follow the element's size (CSS px) and the display's pixel ratio.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize({ width: Math.round(width), height: Math.round(height), dpr: devicePixelRatio });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  // The static profile, painted into an offscreen layer.
  const layer = useMemo(() => {
    const { width, height, dpr } = size;
    if (width === 0 || height === 0) return null;
    const off = document.createElement('canvas');
    off.width = Math.round(width * dpr);
    off.height = Math.round(height * dpr);
    const ctx = off.getContext('2d');
    if (!ctx) return null;
    ctx.scale(dpr, dpr);
    paintProfile(ctx, workout, width, height, { intensity, fromSec }, solid ? 1 : 0.85);
    return off;
  }, [workout, size, intensity, fromSec, solid]);

  // Compose: profile, trace, cursor.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !layer) return;
    const { width, height, dpr } = size;
    if (canvas.width !== layer.width || canvas.height !== layer.height) {
      canvas.width = layer.width;
      canvas.height = layer.height;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(layer, 0, 0);
    ctx.scale(dpr, dpr);

    const scale = graphScale(workout, { width, height }, { intensity, fromSec });
    const totalSec = workout.steps.reduce((sum, s) => sum + s.durationSec, 0);

    if (positionSec !== null && totalSec > 0) {
      // Dim what has been ridden so the remaining part stands out.
      const x = scale.x(Math.min(positionSec, totalSec));
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.fillRect(0, 0, x, height);
    }

    if (trace && ftp > 0) {
      strokeSegments(
        ctx,
        trace.segments(totalSec, width),
        ([sec, watts]) => [scale.x(sec), Math.max(0, scale.y(watts / ftp))],
        { colour: TRACE_COLOUR, width: lines.powerLine },
      );
    }

    if (hrTrace && hrRange) {
      const segments = hrTrace.segments(totalSec, width);
      // 1 px in from the edges, so a clamped line stays visible.
      const toPixel = ([sec, bpm]: Point): Point => [
        scale.x(sec),
        1 + (1 - heartRateFraction(bpm, hrRange.restingHr, hrRange.maxHr)) * (height - 2),
      ];
      strokeSegments(ctx, segments, toPixel, { colour: HR_LINE_OUTLINE, width: lines.hrLine + 2 });
      strokeSegments(ctx, segments, toPixel, { colour: HR_LINE_COLOUR, width: lines.hrLine });
    }

    if (positionSec !== null && totalSec > 0) {
      const x = Math.round(scale.x(Math.min(positionSec, totalSec))) + 0.5;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = lines.cursor;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
  }, [
    layer,
    size,
    workout,
    ftp,
    positionSec,
    trace,
    hrTrace,
    hrRange,
    traceVersion,
    lines,
    intensity,
    fromSec,
  ]);

  return <canvas ref={canvasRef} className={className} />;
}

function paintProfile(
  ctx: CanvasRenderingContext2D,
  workout: Workout,
  width: number,
  height: number,
  adjust: ProfileIntensity,
  blockAlpha: number,
) {
  const scale = graphScale(workout, { width, height }, adjust);
  const bottom = height;
  // A hairline gap between blocks, when they are wide enough to afford it.
  const gapFor = (x0: number, x1: number) => (x1 - x0 > 3 ? 0.5 : 0);

  for (const block of profileBlocks(workout, adjust)) {
    const x0 = scale.x(block.startSec);
    const x1 = scale.x(block.endSec);
    const gap = gapFor(x0, x1);
    const left = x0 + gap;
    const right = x1 - gap;

    if (block.kind === 'power') {
      ctx.fillStyle = ZONE_COLOURS[block.zone];
      ctx.globalAlpha = blockAlpha;
      ctx.beginPath();
      ctx.moveTo(left, bottom);
      ctx.lineTo(left, scale.y(block.from));
      ctx.lineTo(right, scale.y(block.to));
      ctx.lineTo(right, bottom);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      continue;
    }

    // HR and free-ride steps have no watts: a hatched (HR) or outlined (free)
    // band at a fixed height, so they read as "not ERG" at a glance.
    const top = scale.y(NON_POWER_BLOCK_HEIGHT);
    const colour = block.kind === 'heartRate' ? HR_COLOUR : FREE_COLOUR;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    ctx.clip();
    ctx.fillStyle = colour;
    ctx.globalAlpha = block.kind === 'heartRate' ? 0.25 : 0.15;
    ctx.fillRect(left, top, right - left, bottom - top);
    ctx.globalAlpha = 1;
    if (block.kind === 'heartRate') {
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = left - (bottom - top); x < right; x += 6) {
        ctx.moveTo(x, bottom);
        ctx.lineTo(x + (bottom - top), top);
      }
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1;
    ctx.setLineDash(block.kind === 'free' ? [3, 3] : []);
    ctx.strokeRect(left + 0.5, top + 0.5, right - left - 1, bottom - top - 1);
    ctx.setLineDash([]);
  }

  // FTP reference line.
  const ftpY = Math.round(scale.y(1)) + 0.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, ftpY);
  ctx.lineTo(width, ftpY);
  ctx.stroke();
  ctx.setLineDash([]);
}
