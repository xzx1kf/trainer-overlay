import { useEffect, useMemo, useRef, useState } from 'react';
import {
  graphScale,
  NON_POWER_BLOCK_HEIGHT,
  profileBlocks,
  type PowerTrace,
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
const HR_COLOUR = '#c084fc';
const FREE_COLOUR = '#9ca3af';
const TRACE_COLOUR = '#ffffff';

export interface WorkoutGraphProps {
  workout: Workout;
  /** Needed to plot the power trace (watts → FTP fraction). */
  ftp: number;
  /** Where the rider is, in workout seconds; `null` hides the cursor. */
  positionSec?: number | null;
  trace?: PowerTrace;
  /** Bump to redraw after `trace` changed (it is mutated in place). */
  traceVersion?: number;
  className?: string;
}

/**
 * The workout profile coloured by power zone, with the live power trace and
 * a progress cursor on top. Drawn on a canvas: the profile is painted once
 * per size/workout into an offscreen layer, so each live update only copies
 * that layer and draws the trace and cursor.
 */
export function WorkoutGraph({
  workout,
  ftp,
  positionSec = null,
  trace,
  traceVersion = 0,
  className,
}: WorkoutGraphProps) {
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
    paintProfile(ctx, workout, width, height);
    return off;
  }, [workout, size]);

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

    const scale = graphScale(workout, { width, height });
    const totalSec = workout.steps.reduce((sum, s) => sum + s.durationSec, 0);

    if (positionSec !== null && totalSec > 0) {
      // Dim what has been ridden so the remaining part stands out.
      const x = scale.x(Math.min(positionSec, totalSec));
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.fillRect(0, 0, x, height);
    }

    if (trace && ftp > 0) {
      ctx.strokeStyle = TRACE_COLOUR;
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      for (const segment of trace.segments(totalSec, width)) {
        ctx.beginPath();
        segment.forEach(([sec, watts], i) => {
          const px = scale.x(sec);
          const py = Math.max(0, scale.y(watts / ftp));
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        if (segment.length === 1)
          ctx.lineTo(scale.x(segment[0]![0]) + 1, scale.y(segment[0]![1] / ftp));
        ctx.stroke();
      }
    }

    if (positionSec !== null && totalSec > 0) {
      const x = Math.round(scale.x(Math.min(positionSec, totalSec))) + 0.5;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
  }, [layer, size, workout, ftp, positionSec, trace, traceVersion]);

  return <canvas ref={canvasRef} className={className} />;
}

function paintProfile(
  ctx: CanvasRenderingContext2D,
  workout: Workout,
  width: number,
  height: number,
) {
  const scale = graphScale(workout, { width, height });
  const bottom = height;
  // A hairline gap between blocks, when they are wide enough to afford it.
  const gapFor = (x0: number, x1: number) => (x1 - x0 > 3 ? 0.5 : 0);

  for (const block of profileBlocks(workout)) {
    const x0 = scale.x(block.startSec);
    const x1 = scale.x(block.endSec);
    const gap = gapFor(x0, x1);
    const left = x0 + gap;
    const right = x1 - gap;

    if (block.kind === 'power') {
      ctx.fillStyle = ZONE_COLOURS[block.zone];
      ctx.globalAlpha = 0.85;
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
