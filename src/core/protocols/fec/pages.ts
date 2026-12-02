/**
 * Decoders for the FE-C data pages the Neo 2 broadcasts. Field layouts follow
 * the ANT+ FE-C profile; byte 0 of every page is the page number.
 */
import { FEC_PAGE_LENGTH } from './frame';

/** Fitness equipment state, shared by pages 16 and 25 (byte 7, bits 4-6). */
export type FeState = 'reserved' | 'asleep' | 'ready' | 'in-use' | 'finished' | 'unknown';

const FE_STATES: Record<number, FeState> = {
  0: 'reserved',
  1: 'asleep',
  2: 'ready',
  3: 'in-use',
  4: 'finished',
};

export const FecPageNumber = {
  generalFeData: 16,
  specificTrainerData: 25,
  basicResistance: 48,
  targetPower: 49,
  commandStatus: 71,
} as const;

/** Page 16: general fitness equipment data. */
export interface GeneralFeDataPage {
  kind: 'generalFeData';
  page: 16;
  /** 25 = trainer / stationary bike. */
  equipmentType: number;
  /** Elapsed time in 0.25 s units; rolls over at 256 (64 s). */
  elapsedTimeRaw: number;
  /** Distance in metres; rolls over at 256. */
  distanceRaw: number;
  /** Speed in m/s, or `null` when the trainer reports it invalid. */
  speedMps: number | null;
  /** Heart rate from the trainer, or `null` when invalid (the Neo 2 never has one). */
  heartRateBpm: number | null;
  distanceEnabled: boolean;
  /** True when `speedMps` is virtual (computed from power) rather than measured. */
  virtualSpeed: boolean;
  feState: FeState;
  lapToggle: boolean;
}

/** Whether the trainer can hold the ERG target (page 25, byte 7 bits 0-1). */
export type TargetPowerStatus = 'at-target' | 'speed-too-low' | 'speed-too-high' | 'limit-reached';

const TARGET_POWER_STATUSES: TargetPowerStatus[] = [
  'at-target',
  'speed-too-low',
  'speed-too-high',
  'limit-reached',
];

/** Page 25: specific trainer / stationary bike data. */
export interface SpecificTrainerDataPage {
  kind: 'specificTrainerData';
  page: 25;
  /** Increments with each power event; rolls over at 256. */
  eventCount: number;
  /** Cadence in rpm, or `null` when invalid. */
  cadenceRpm: number | null;
  /** Sum of instantaneous power over events, in watts; rolls over at 65536. */
  accumulatedPowerW: number;
  /** Instantaneous power in watts, or `null` when invalid. */
  instantaneousPowerW: number | null;
  powerCalibrationRequired: boolean;
  resistanceCalibrationRequired: boolean;
  userConfigurationRequired: boolean;
  targetPowerStatus: TargetPowerStatus;
  feState: FeState;
  lapToggle: boolean;
}

export type CommandStatus =
  'pass' | 'fail' | 'not-supported' | 'rejected' | 'pending' | 'uninitialized' | 'unknown';

const COMMAND_STATUSES: Record<number, CommandStatus> = {
  0: 'pass',
  1: 'fail',
  2: 'not-supported',
  3: 'rejected',
  4: 'pending',
  255: 'uninitialized',
};

/** Page 71: status of the last command the trainer received. */
export interface CommandStatusPage {
  kind: 'commandStatus';
  page: 71;
  /** Page number of the last command received, or `null` if none yet. */
  lastCommandPage: number | null;
  /** Sequence number of that command, or `null` if none yet. */
  sequence: number | null;
  status: CommandStatus;
  /** The raw status byte, for statuses this code doesn't know. */
  statusCode: number;
  /** Bytes 4-7 of the last command, echoed back. */
  data: Uint8Array;
  /** The confirmed ERG target, when the last command was page 49. */
  targetPowerW?: number;
  /** The confirmed resistance, when the last command was page 48. */
  resistancePercent?: number;
}

/** A page this codec doesn't decode, kept so nothing is dropped silently. */
export interface UnknownPage {
  kind: 'unknown';
  page: number;
  raw: Uint8Array;
}

/** Discriminated on `kind` (`page` alone can't narrow: an unknown page may have any number). */
export type FecPage = GeneralFeDataPage | SpecificTrainerDataPage | CommandStatusPage | UnknownPage;

export type FecPageResult = { ok: true; page: FecPage } | { ok: false; error: string };

/** Decode an 8-byte FE-C page. Never throws. */
export function decodeFecPage(page: Uint8Array): FecPageResult {
  if (page.length !== FEC_PAGE_LENGTH) {
    return { ok: false, error: `FE-C page must be ${FEC_PAGE_LENGTH} bytes, got ${page.length}` };
  }
  const b = (i: number) => page[i]!;
  const feState = FE_STATES[(b(7) >> 4) & 0x07] ?? 'unknown';
  const lapToggle = (b(7) & 0x80) !== 0;

  switch (b(0)) {
    case FecPageNumber.generalFeData: {
      const speedRaw = b(4) | (b(5) << 8);
      return {
        ok: true,
        page: {
          kind: 'generalFeData',
          page: 16,
          equipmentType: b(1) & 0x1f,
          elapsedTimeRaw: b(2),
          distanceRaw: b(3),
          speedMps: speedRaw === 0xffff ? null : speedRaw / 1000,
          heartRateBpm: b(6) === 0xff || b(6) === 0 ? null : b(6),
          distanceEnabled: (b(7) & 0x04) !== 0,
          virtualSpeed: (b(7) & 0x08) !== 0,
          feState,
          lapToggle,
        },
      };
    }
    case FecPageNumber.specificTrainerData: {
      const powerRaw = b(5) | ((b(6) & 0x0f) << 8);
      const status = b(6) >> 4;
      return {
        ok: true,
        page: {
          kind: 'specificTrainerData',
          page: 25,
          eventCount: b(1),
          cadenceRpm: b(2) === 0xff ? null : b(2),
          accumulatedPowerW: b(3) | (b(4) << 8),
          instantaneousPowerW: powerRaw === 0xfff ? null : powerRaw,
          powerCalibrationRequired: (status & 0x1) !== 0,
          resistanceCalibrationRequired: (status & 0x2) !== 0,
          userConfigurationRequired: (status & 0x4) !== 0,
          targetPowerStatus: TARGET_POWER_STATUSES[b(7) & 0x03]!,
          feState,
          lapToggle,
        },
      };
    }
    case FecPageNumber.commandStatus: {
      const data = page.slice(4, 8);
      const decoded: CommandStatusPage = {
        kind: 'commandStatus',
        page: 71,
        lastCommandPage: b(1) === 0xff ? null : b(1),
        sequence: b(2) === 0xff ? null : b(2),
        status: COMMAND_STATUSES[b(3)] ?? 'unknown',
        statusCode: b(3),
        data,
      };
      // The echoed bytes are the command's bytes 4-7.
      if (decoded.lastCommandPage === FecPageNumber.targetPower) {
        decoded.targetPowerW = (data[2]! | (data[3]! << 8)) / 4;
      } else if (decoded.lastCommandPage === FecPageNumber.basicResistance) {
        decoded.resistancePercent = data[3]! / 2;
      }
      return { ok: true, page: decoded };
    }
    default:
      return { ok: true, page: { kind: 'unknown', page: b(0), raw: page.slice() } };
  }
}

/**
 * Average power between two page-25 samples, from the accumulated-power and
 * event counters (handles roll-over). Smoother than instantaneous power, and
 * correct across dropped notifications. `null` if no new power event.
 */
export function averagePowerBetween(
  previous: Pick<SpecificTrainerDataPage, 'eventCount' | 'accumulatedPowerW'>,
  current: Pick<SpecificTrainerDataPage, 'eventCount' | 'accumulatedPowerW'>,
): number | null {
  const events = (current.eventCount - previous.eventCount + 256) % 256;
  if (events === 0) return null;
  const watts = (current.accumulatedPowerW - previous.accumulatedPowerW + 65536) % 65536;
  return watts / events;
}
