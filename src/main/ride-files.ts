import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { MAX_RIDE_FILE_BYTES, type RideFileInfo, type SavedRide } from '../preload/api';

/** Characters Windows doesn't allow in file names, plus control characters. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * "2026-12-03 1830 Norwegian Sub-T 6x5m.fit": local start time, then the
 * workout name made safe for Windows (no reserved characters, no trailing
 * dots or spaces, not too long).
 */
export function rideFileName(info: RideFileInfo): string {
  const d = new Date(info.startMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
  const name = info.workoutName
    .replace(UNSAFE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '');
  return `${stamp}${name ? ` ${name}` : ''}.fit`;
}

/** A FIT file starts with its header size (12 or 14) and has ".FIT" at bytes 8–11. */
export function looksLikeFit(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 14 &&
    (bytes[0] === 12 || bytes[0] === 14) &&
    bytes[8] === 0x2e &&
    bytes[9] === 0x46 &&
    bytes[10] === 0x49 &&
    bytes[11] === 0x54
  );
}

export interface RideFilesOptions {
  /** Folder rides are saved in. */
  dir: string;
  /** Ask where to export a copy (save dialog). `undefined` if cancelled. */
  chooseExportPath(defaultName: string): Promise<string | undefined>;
  /** Show a file in Explorer. */
  showItemInFolder(path: string): void;
  /** Open a folder in Explorer; resolves to an error message, or '' on success. */
  openPath(path: string): Promise<string>;
}

/**
 * Saves rides as .fit files. Paths only come back in from the renderer for
 * files saved here this session, so the renderer can't point export or
 * "show in folder" at anything else on disk.
 */
export class RideFiles {
  private readonly saved = new Set<string>();

  constructor(private readonly options: RideFilesOptions) {}

  async save(bytes: unknown, info: unknown): Promise<SavedRide> {
    if (!(bytes instanceof Uint8Array)) throw new Error('Ride data must be bytes');
    if (bytes.length > MAX_RIDE_FILE_BYTES) throw new Error('Ride file is too large');
    if (!looksLikeFit(bytes)) throw new Error('Ride data is not a FIT file');
    const checked = checkInfo(info);

    await mkdir(this.options.dir, { recursive: true });
    const base = rideFileName(checked).replace(/\.fit$/, '');
    // Never overwrite: "name.fit", then "name (2).fit", …
    for (let n = 1; n < 1000; n++) {
      const fileName = n === 1 ? `${base}.fit` : `${base} (${n}).fit`;
      const path = join(this.options.dir, fileName);
      try {
        await writeFile(path, bytes, { flag: 'wx' });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw error;
      }
      this.saved.add(path);
      return {
        path,
        fileName,
        ...(checked.pairedEventId !== undefined ? { pairedEventId: checked.pairedEventId } : {}),
      };
    }
    throw new Error('Could not find a free file name');
  }

  async exportFile(path: unknown): Promise<string | null> {
    const known = this.known(path);
    const target = await this.options.chooseExportPath(basename(known));
    if (!target) return null;
    await copyFile(known, target);
    return target;
  }

  showInFolder(path: unknown): void {
    this.options.showItemInFolder(this.known(path));
  }

  /** Open the rides folder, creating it first so it opens before the first ride too. */
  async openFolder(): Promise<void> {
    await mkdir(this.options.dir, { recursive: true });
    const error = await this.options.openPath(this.options.dir);
    if (error) throw new Error(`Could not open the rides folder: ${error}`);
  }

  private known(path: unknown): string {
    if (typeof path !== 'string' || !this.saved.has(path)) {
      throw new Error('Unknown ride file');
    }
    return path;
  }
}

function checkInfo(info: unknown): RideFileInfo {
  const i = (typeof info === 'object' && info !== null ? info : {}) as Record<string, unknown>;
  const { workoutName, startMs, pairedEventId } = i;
  if (typeof workoutName !== 'string') throw new Error('Ride info needs a workout name');
  if (typeof startMs !== 'number' || !Number.isFinite(startMs)) {
    throw new Error('Ride info needs a start time');
  }
  if (pairedEventId === undefined) return { workoutName, startMs };
  if (!Number.isInteger(pairedEventId) || (pairedEventId as number) <= 0) {
    throw new Error('Ride info has an invalid planned workout id');
  }
  return { workoutName, startMs, pairedEventId: pairedEventId as number };
}
