import type { ErgMode, InstantTarget } from '../../core';

type HeartRateMode = Extract<ErgMode, { kind: 'heartRate' }>;

/** An intensity as whole percent, e.g. 0.97 → "97 %" (or "97%" `compact`, for the overlay). */
export function formatIntensity(intensity: number, compact = false): string {
  return `${Math.round(intensity * 100)}${compact ? '' : ' '}%`;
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

export interface ErgDescription {
  text: string;
  /** Fits the overlay's one-line read-out. */
  short: string;
  /** ERG is released: the rider sets the power. */
  off: boolean;
  /** Something needs the rider's attention (heart-rate ERG without heart rate, or HR too high). */
  warn: boolean;
}

const plain = (text: string, short = text): ErgDescription => ({
  text,
  short,
  off: false,
  warn: false,
});

/** Heart-rate ERG, e.g. "HR ERG ♥130 → 165 W", with a warning when it can't steer. */
function describeHeartRateErg(mode: HeartRateMode): ErgDescription {
  const base = `HR ERG ♥${mode.targetBpm} → ${mode.watts} W`;
  switch (mode.status) {
    case 'tracking':
      return plain(base);
    case 'tooHigh':
      return {
        text: `${base} · heart rate well above target, easing off`,
        short: `${base} ↓`,
        off: false,
        warn: true,
      };
    case 'noHeartRate':
      return {
        text: `HR ERG ♥${mode.targetBpm} · no heart rate, holding ${mode.watts} W`,
        short: `No HR · holding ${mode.watts} W`,
        off: false,
        warn: true,
      };
  }
}

/** What the trainer is doing, in words. */
export function describeErg(mode: ErgMode): ErgDescription {
  switch (mode.kind) {
    case 'idle':
      return plain('–');
    case 'erg':
      return plain(`ERG ${mode.watts} W`);
    case 'heartRate':
      return describeHeartRateErg(mode);
    case 'paused':
      return mode.watts === null
        ? plain('Paused · trainer unchanged', 'Paused')
        : plain(`Paused · ERG ${mode.watts} W`, 'Paused');
    case 'released': {
      const [long, short] = (
        {
          free: ['free ride', 'ERG off · free'],
          finished: ['workout finished', 'Finished'],
        } as const
      )[mode.reason];
      return { text: `ERG off: ${long}`, short, off: true, warn: false };
    }
  }
}
