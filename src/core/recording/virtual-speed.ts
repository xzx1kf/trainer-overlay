/**
 * Virtual speed and distance for an indoor ride, from power (#52).
 *
 * The Neo 2 reports flywheel speed, which follows the gear and cadence, not
 * the power: captures show 31 km/h at 100 W and 28.7 km/h at 146 W (the
 * "virtual speed" flag is off). So, like most training apps, speed is
 * worked out from power instead: a rider on a flat road with no wind, whose
 * kinetic energy changes by the power put in minus what rolling resistance
 * and air drag take out:
 *
 *   d(½ m v²)/dt = P − (Crr·m·g + ½·ρ·CdA·v²)·v
 *
 * The mass makes it speed up and slow down gradually, as on a road, rather
 * than jumping with every change in power. Steady speeds: about 26 km/h at
 * 100 W, 30 km/h at 150 W, 37 km/h at 250 W for a 75 kg rider.
 */
import type { RideSample } from './ride-recorder';

export interface VirtualSpeedModel {
  /** Rider weight, kg. */
  riderMassKg: number;
  /** Bike weight, kg. Default 8. */
  bikeMassKg?: number;
  /** Rolling resistance coefficient. Default 0.004 (road tyres, smooth tarmac). */
  crr?: number;
  /** Drag area, m². Default 0.32 (on the hoods). */
  cdA?: number;
  /** Air density, kg/m³. Default 1.225 (sea level, 15 °C). */
  airDensity?: number;
}

/** Speed and distance at one sample. */
export interface VirtualSpeedPoint {
  /** m/s at the sample's time. */
  speedMps: number;
  /** Metres ridden from the start to the sample's time. */
  distanceM: number;
}

const G = 9.81;
/** Integration step, s. */
const STEP_SEC = 0.25;
/** A gap between samples longer than this is a stop (pause, no data): start again from 0. */
const MAX_GAP_SEC = 3;

/**
 * Speed and distance at each sample, in order. Samples are one a second
 * (see {@link RideRecorder}); missing power counts as 0 W (coasting).
 */
export function virtualSpeedTrack(
  samples: readonly RideSample[],
  model: VirtualSpeedModel,
): VirtualSpeedPoint[] {
  const mass = model.riderMassKg + (model.bikeMassKg ?? 8);
  if (!(Number.isFinite(mass) && mass > 0)) {
    throw new RangeError(`Rider and bike mass must be > 0 kg, got ${mass}`);
  }
  const rolling = (model.crr ?? 0.004) * mass * G;
  const drag = 0.5 * (model.airDensity ?? 1.225) * (model.cdA ?? 0.32);

  const points: VirtualSpeedPoint[] = [];
  let speed = 0;
  let distance = 0;
  let lastMs: number | undefined;
  for (const sample of samples) {
    const gapSec = lastMs === undefined ? Infinity : (sample.timeMs - lastMs) / 1000;
    lastMs = sample.timeMs;
    // The first sample, or the first after a stop: one second from standing.
    let dt = gapSec;
    if (!(gapSec > 0 && gapSec <= MAX_GAP_SEC)) {
      speed = 0;
      dt = 1;
    }
    const power = Math.max(0, sample.powerW ?? 0);
    for (let t = 0; t < dt - 1e-9; t += STEP_SEC) {
      const h = Math.min(STEP_SEC, dt - t);
      const energy =
        0.5 * mass * speed * speed + (power - (rolling + drag * speed * speed) * speed) * h;
      const next = energy > 0 ? Math.sqrt((2 * energy) / mass) : 0;
      distance += ((speed + next) / 2) * h;
      speed = next;
    }
    points.push({ speedMps: speed, distanceM: distance });
  }
  return points;
}
