import type { Target, Workout } from '../workout/types';
import type { ProfileIntensity } from './graph';

/** The words written on one step of the profile, and where the step sits. */
export interface ProfileLabel {
  startSec: number;
  endSec: number;
  /** The step's label, or "Step 3". */
  name: string;
  kind: Target['kind'];
  /** Lowest point of the block's top edge, as an FTP fraction; `null` if it has no power. */
  height: number | null;
  /** "257 W", "143 to 214 W", "135 bpm", "90 % LTHR" or "Free ride". */
  target: string;
  /** The same for a narrow block: "257", "143–214", "135", "90 %" or "Free". */
  shortTarget: string;
  /** "5 min", "1:30" or "30 s". */
  duration: string;
}

/** A step's length in as few characters as possible: "5 min", "1:30", "30 s". */
export function formatStepDuration(sec: number): string {
  const whole = Math.round(sec);
  if (whole < 60) return `${whole} s`;
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return s === 0 ? `${m} min` : `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * What to write on each step of the profile; zero-length steps are left out,
 * as in the profile. With `adjust`, the power of steps starting at or after
 * `adjust.fromSec` is scaled, rounded the way it is sent to the trainer.
 */
export function profileLabels(
  workout: Workout,
  ftp: number,
  adjust?: ProfileIntensity,
): ProfileLabel[] {
  const labels: ProfileLabel[] = [];
  let startSec = 0;
  workout.steps.forEach((step, i) => {
    const endSec = startSec + step.durationSec;
    if (step.durationSec > 0) {
      const scale = adjust && startSec >= adjust.fromSec ? adjust.intensity : 1;
      labels.push({
        startSec,
        endSec,
        name: step.label ?? `Step ${i + 1}`,
        kind: step.target.kind,
        ...targetWords(step.target, ftp, scale),
        duration: formatStepDuration(step.durationSec),
      });
    }
    startSec = endSec;
  });
  return labels;
}

function targetWords(
  target: Target,
  ftp: number,
  scale: number,
): Pick<ProfileLabel, 'height' | 'target' | 'shortTarget'> {
  const watts = (fraction: number) => Math.round(ftp * fraction * scale);
  switch (target.kind) {
    case 'power': {
      const w = watts(target.ftpFraction);
      return { height: target.ftpFraction * scale, target: `${w} W`, shortTarget: `${w}` };
    }
    case 'powerRamp': {
      const [from, to] = [watts(target.from), watts(target.to)];
      return {
        height: Math.min(target.from, target.to) * scale,
        target: `${from} to ${to} W`,
        shortTarget: `${from}–${to}`,
      };
    }
    case 'heartRate': {
      if ('bpm' in target) {
        return { height: null, target: `${target.bpm} bpm`, shortTarget: `${target.bpm}` };
      }
      const percent = Math.round(target.lthrFraction * 100);
      return { height: null, target: `${percent} % LTHR`, shortTarget: `${percent} %` };
    }
    case 'free':
      return { height: null, target: 'Free ride', shortTarget: 'Free' };
  }
}
