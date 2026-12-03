import type { ErgMode, InstantTarget } from '../../core';

/** m:ss, rounding up so a lap shows 0:00 only when it is over. */
export function clock(sec: number): string {
  const whole = Math.max(0, Math.ceil(sec));
  const m = Math.floor(whole / 60);
  return `${m}:${String(whole % 60).padStart(2, '0')}`;
}

export function describeTarget(target: InstantTarget | null): string {
  if (!target) return '–';
  switch (target.kind) {
    case 'power':
      return `${Math.round(target.ftpFraction * 100)} % FTP`;
    case 'heartRate':
      return 'bpm' in target
        ? `${target.bpm} bpm`
        : `${Math.round(target.lthrFraction * 100)} % LTHR`;
    case 'free':
      return 'Free ride';
  }
}

/**
 * What the trainer is doing, in words. `short` fits the overlay's one-line
 * read-out; `off` marks ERG as released.
 */
export function describeErg(mode: ErgMode): { text: string; short: string; off: boolean } {
  switch (mode.kind) {
    case 'idle':
      return { text: '–', short: '–', off: false };
    case 'erg':
      return { text: `ERG ${mode.watts} W`, short: `ERG ${mode.watts} W`, off: false };
    case 'paused':
      return mode.watts === null
        ? { text: 'Paused · trainer unchanged', short: 'Paused', off: false }
        : { text: `Paused · ERG ${mode.watts} W`, short: 'Paused', off: false };
    case 'released': {
      const [long, short] = (
        {
          heartRate: ['heart-rate step, ride to the target', 'ERG off · HR'],
          free: ['free ride', 'ERG off · free'],
          finished: ['workout finished', 'Finished'],
        } as const
      )[mode.reason];
      return { text: `ERG off: ${long}`, short, off: true };
    }
  }
}
