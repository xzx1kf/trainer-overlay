import { ipcMain } from 'electron';
import {
  IpcChannel,
  MAX_INTERVALS_KEY_LENGTH,
  type IntervalsAccount,
  type PlannedWorkoutsResult,
  type RideUploadStatus,
  type SavedRide,
  type SetIntervalsKeyResult,
} from '../../preload/api';
import { parsePlannedEvents } from '../../core';
import { activityUrl, IntervalsClient, IntervalsError } from './client';
import { KeyStore, type KeyCrypto } from './key-store';
import { Uploader, type RideUpload } from './uploader';

export interface IntervalsServiceOptions {
  keyFile: string;
  queueFile: string;
  crypto: KeyCrypto;
  userAgent: string;
  /** Whether saved rides should be uploaded (the setting). */
  autoUpload(): boolean;
  /** Tell every window (account changes, upload progress). */
  broadcast(channel: string, value: unknown): void;
}

/** Planned workouts are listed for today and this many days in all. */
const PLANNED_DAYS = 7;

/** yyyy-MM-dd in this computer's time zone. */
function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toStatus(upload: RideUpload): RideUploadStatus {
  const status: RideUploadStatus = { path: upload.path, state: upload.state };
  const id = upload.activityIds?.[0];
  if (id) status.activityUrl = activityUrl(id);
  if (upload.duplicate) status.duplicate = true;
  if (upload.error) status.error = upload.error;
  if (upload.willRetry) status.willRetry = true;
  return status;
}

/**
 * intervals.icu in the main process: the encrypted API key, and uploading
 * saved rides. The key only ever leaves this process in requests to
 * intervals.icu; renderers learn whether one is set and whose it is.
 */
export class IntervalsService {
  private readonly client: IntervalsClient;
  private readonly keys: KeyStore;
  private readonly uploader: Uploader;

  constructor(private readonly options: IntervalsServiceOptions) {
    this.client = new IntervalsClient({ userAgent: options.userAgent });
    this.keys = new KeyStore(options.keyFile, options.crypto);
    this.uploader = new Uploader({
      client: this.client,
      apiKey: () => this.keys.key(),
      queueFile: options.queueFile,
      onChange: (upload) => options.broadcast(IpcChannel.rideUpload, toStatus(upload)),
    });
  }

  /** Carry on with uploads left from the last run, and register the IPC handlers. */
  async start(): Promise<void> {
    await this.uploader.load();
    ipcMain.handle(IpcChannel.getIntervalsAccount, () => this.account());
    ipcMain.handle(IpcChannel.setIntervalsKey, (_event, apiKey: unknown) => this.setKey(apiKey));
    ipcMain.handle(IpcChannel.removeIntervalsKey, () => this.removeKey());
    ipcMain.handle(IpcChannel.getRideUpload, (_event, path: unknown) => {
      if (typeof path !== 'string') return null;
      const upload = this.uploader.status(path);
      return upload ? toStatus(upload) : null;
    });
    ipcMain.handle(IpcChannel.retryRideUpload, (_event, path: unknown) => {
      if (typeof path === 'string') this.uploader.retry(path);
    });
    ipcMain.handle(IpcChannel.listPlannedWorkouts, () => this.listPlanned());
  }

  /** A ride file was just saved: upload it if that's switched on and a key is set. */
  async rideSaved(ride: SavedRide): Promise<void> {
    if (!this.options.autoUpload()) return;
    if (!(await this.keys.account())) return;
    this.uploader.enqueue(ride.path, ride.fileName, ride.pairedEventId);
  }

  dispose(): void {
    this.uploader.dispose();
  }

  /** Planned rides for today and the next {@link PLANNED_DAYS} - 1 days, local dates. */
  private async listPlanned(): Promise<PlannedWorkoutsResult> {
    const apiKey = await this.keys.key();
    if (!apiKey) {
      return {
        ok: false,
        reason: 'no-key',
        error: 'Add your intervals.icu API key in Settings to see your planned workouts.',
      };
    }
    const oldest = localDate(new Date());
    const newest = localDate(new Date(Date.now() + (PLANNED_DAYS - 1) * 86_400_000));
    try {
      const reply = await this.client.listPlannedEvents(apiKey, oldest, newest);
      return { ok: true, workouts: parsePlannedEvents(reply), oldest, newest };
    } catch (error) {
      if (error instanceof IntervalsError && error.kind === 'auth') {
        return {
          ok: false,
          reason: 'auth',
          error: 'intervals.icu did not accept the API key. Check it below.',
        };
      }
      if (error instanceof IntervalsError && error.kind === 'network') {
        return {
          ok: false,
          reason: 'offline',
          error: "Couldn't reach intervals.icu. Check the internet connection and try again.",
        };
      }
      return {
        ok: false,
        reason: 'error',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async account(): Promise<IntervalsAccount> {
    const account = await this.keys.account();
    return {
      connected: account !== null,
      ...(account ?? {}),
      secureStorage: this.options.crypto.isAvailable(),
    };
  }

  private async setKey(raw: unknown): Promise<SetIntervalsKeyResult> {
    if (typeof raw !== 'string') return { ok: false, error: 'The API key must be text' };
    const apiKey = raw.trim();
    if (!apiKey) return { ok: false, error: 'Paste your API key first' };
    if (apiKey.length > MAX_INTERVALS_KEY_LENGTH || /\s/.test(apiKey)) {
      return { ok: false, error: "That doesn't look like an intervals.icu API key" };
    }
    if (!this.options.crypto.isAvailable()) {
      return {
        ok: false,
        error: 'This computer cannot store the key securely, so it was not saved',
      };
    }
    try {
      const athlete = await this.client.getAthlete(apiKey);
      await this.keys.save(apiKey, { athleteId: athlete.id, athleteName: athlete.name });
    } catch (error) {
      const message =
        error instanceof IntervalsError && error.kind === 'auth'
          ? 'intervals.icu did not accept that key. Check it on intervals.icu under Settings → Developer Settings.'
          : error instanceof Error
            ? error.message
            : String(error);
      return { ok: false, error: message };
    }
    // Uploads that failed for want of a (working) key get another go.
    this.uploader.retryAll();
    const account = await this.account();
    this.options.broadcast(IpcChannel.intervalsAccount, account);
    return { ok: true, account };
  }

  private async removeKey(): Promise<void> {
    await this.keys.clear();
    this.options.broadcast(IpcChannel.intervalsAccount, await this.account());
  }
}
