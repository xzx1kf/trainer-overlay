import { readFile, rename, writeFile } from 'node:fs/promises';
import { IntervalsError, type IntervalsClient } from './client';

export type UploadState = 'pending' | 'uploading' | 'uploaded' | 'failed';

/** One ride file's journey to intervals.icu. */
export interface RideUpload {
  path: string;
  fileName: string;
  /** The intervals.icu planned workout this ride was for (#48). */
  pairedEventId?: number;
  state: UploadState;
  attempts: number;
  /** Activity ids once uploaded. */
  activityIds?: string[];
  /** True when intervals.icu already had this exact file. */
  duplicate?: boolean;
  /** Why the last attempt failed. */
  error?: string;
  /** A failed upload that will be tried again by itself. */
  willRetry?: boolean;
  /** Unix ms of the next automatic attempt. */
  nextAttemptAt?: number;
}

export interface UploaderOptions {
  client: Pick<IntervalsClient, 'uploadFit'>;
  /** The decrypted API key, or `null` if none is set. */
  apiKey(): Promise<string | null>;
  /** Where the queue is kept between runs. */
  queueFile: string;
  readFile?: (path: string) => Promise<Uint8Array>;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
  /** Waits before automatic retries; the last repeats. Default 1, 5, 15, 60 min. */
  retryDelaysMs?: readonly number[];
  /** Told about every change, for the UI. */
  onChange?: (upload: RideUpload) => void;
  log?: (message: string) => void;
}

/** Uploads kept in the queue file (newest last); older finished ones are dropped. */
const MAX_KEPT = 200;

/**
 * Uploads saved rides to intervals.icu, one at a time, retrying failures
 * (also after a restart) without ever sending a file twice: an uploaded ride
 * stays recorded as uploaded, and intervals.icu de-duplicates by file hash
 * anyway, so even a retry after an ambiguous failure can't create a copy.
 */
export class Uploader {
  private uploads: RideUpload[] = [];
  private busy = false;
  private timer: unknown;
  private saving: Promise<void> = Promise.resolve();
  /** Waiting for the queue to have nothing in flight and nothing due. */
  private idleWaiters: (() => void)[] = [];

  private readonly read: (path: string) => Promise<Uint8Array>;
  private readonly now: () => number;
  private readonly setTimer: (run: () => void, ms: number) => unknown;
  private readonly clearTimer: (timer: unknown) => void;
  private readonly retryDelaysMs: readonly number[];
  private readonly log: (message: string) => void;

  constructor(private readonly options: UploaderOptions) {
    this.read = options.readFile ?? ((path) => readFile(path));
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimer =
      options.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this.retryDelaysMs = options.retryDelaysMs ?? [60_000, 300_000, 900_000, 3_600_000];
    this.log = options.log ?? ((m) => console.warn(`[intervals] ${m}`));
  }

  /** Read the queue left by the last run and carry on with anything unfinished. */
  async load(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.options.queueFile, 'utf8')) as unknown;
      if (Array.isArray(raw)) this.uploads = raw.filter(isRideUpload);
    } catch {
      this.uploads = [];
    }
    for (const u of this.uploads) {
      // An upload interrupted by quitting: try again (intervals.icu dedupes if it got through).
      if (u.state === 'uploading') u.state = 'pending';
      // A new start is a good moment to retry (the network may be back): no back-off wait.
      if (u.state === 'failed' && u.willRetry) u.nextAttemptAt = this.now();
    }
    this.schedule();
  }

  /** A ride file was saved: upload it (unless it already has been). */
  enqueue(path: string, fileName: string, pairedEventId?: number): void {
    const existing = this.find(path);
    if (existing && existing.state !== 'failed') return;
    if (existing) this.reset(existing);
    else {
      this.uploads.push({
        path,
        fileName,
        ...(pairedEventId !== undefined ? { pairedEventId } : {}),
        state: 'pending',
        attempts: 0,
      });
    }
    this.changed(this.find(path)!);
    this.schedule();
  }

  /** Try a failed upload again now (the rider asked to). */
  retry(path: string): void {
    const upload = this.find(path);
    if (!upload || upload.state !== 'failed') return;
    this.reset(upload);
    this.changed(upload);
    this.schedule();
  }

  /** A new key was set: uploads refused for the old key get another go. */
  retryAll(): void {
    for (const u of this.uploads) {
      if (u.state === 'failed') {
        this.reset(u);
        this.changed(u);
      }
    }
    this.schedule();
  }

  status(path: string): RideUpload | undefined {
    const upload = this.find(path);
    return upload && { ...upload };
  }

  /**
   * Resolves once no upload is in flight, none is due now (retries may still
   * be scheduled), and the queue file is written.
   */
  async whenIdle(): Promise<void> {
    if (this.busy || this.nextDue()) {
      await new Promise<void>((resolve) => this.idleWaiters.push(resolve));
    }
    await this.saving;
  }

  /** Wait for the queue file to be written (tests, shutdown). */
  flush(): Promise<void> {
    return this.saving;
  }

  dispose(): void {
    if (this.timer !== undefined) this.clearTimer(this.timer);
    this.timer = undefined;
  }

  /** The first upload that should run now, if any. */
  private nextDue(): RideUpload | undefined {
    const now = this.now();
    return this.uploads.find(
      (u) =>
        u.state === 'pending' ||
        (u.state === 'failed' && u.willRetry && (u.nextAttemptAt ?? 0) <= now),
    );
  }

  private find(path: string): RideUpload | undefined {
    return this.uploads.find((u) => u.path === path);
  }

  private reset(upload: RideUpload): void {
    upload.state = 'pending';
    delete upload.error;
    delete upload.willRetry;
    delete upload.nextAttemptAt;
  }

  /** Start the next due upload, or set a timer for the next retry. */
  private schedule(): void {
    if (this.busy) return;
    if (this.timer !== undefined) this.clearTimer(this.timer);
    this.timer = undefined;

    const now = this.now();
    const due = this.nextDue();
    if (due) {
      void this.upload(due);
      return;
    }
    for (const resolve of this.idleWaiters.splice(0)) resolve();
    const next = this.uploads
      .filter((u) => u.state === 'failed' && u.willRetry && u.nextAttemptAt !== undefined)
      .reduce<number | undefined>((t, u) => Math.min(t ?? Infinity, u.nextAttemptAt!), undefined);
    if (next !== undefined) {
      this.timer = this.setTimer(
        () => {
          this.timer = undefined;
          this.schedule();
        },
        Math.max(0, next - now),
      );
    }
  }

  private async upload(upload: RideUpload): Promise<void> {
    this.busy = true;
    upload.state = 'uploading';
    upload.attempts++;
    this.changed(upload);
    try {
      const apiKey = await this.options.apiKey();
      if (!apiKey) throw new IntervalsError('auth', 'No intervals.icu API key is set');
      let bytes: Uint8Array;
      try {
        bytes = await this.read(upload.path);
      } catch {
        // The file is gone (deleted or moved): nothing to retry with.
        throw Object.assign(new Error('The ride file is no longer there'), { permanent: true });
      }
      const result = await this.options.client.uploadFit(
        apiKey,
        bytes,
        upload.fileName,
        upload.pairedEventId,
      );
      upload.state = 'uploaded';
      upload.activityIds = result.activityIds;
      upload.duplicate = !result.created;
      delete upload.error;
      delete upload.willRetry;
      delete upload.nextAttemptAt;
    } catch (error) {
      upload.state = 'failed';
      upload.error = error instanceof Error ? error.message : String(error);
      const retryable =
        error instanceof IntervalsError
          ? error.retryable
          : !(error as { permanent?: boolean }).permanent;
      upload.willRetry = retryable;
      if (retryable) {
        const delays = this.retryDelaysMs;
        const backoff = delays[Math.min(upload.attempts - 1, delays.length - 1)] ?? 60_000;
        const asked = error instanceof IntervalsError ? (error.retryAfterSec ?? 0) * 1000 : 0;
        upload.nextAttemptAt = this.now() + Math.max(backoff, asked);
      } else {
        delete upload.nextAttemptAt;
      }
      this.log(`Upload of ${upload.fileName} failed: ${upload.error}`);
    } finally {
      this.busy = false;
    }
    this.changed(upload);
    this.schedule();
  }

  private changed(upload: RideUpload): void {
    this.options.onChange?.({ ...upload });
    this.persist();
  }

  /** Save the queue, one write after another so an older one never lands last. */
  private persist(): void {
    const finished = this.uploads.filter((u) => u.state === 'uploaded');
    if (finished.length > MAX_KEPT) {
      const drop = new Set(finished.slice(0, finished.length - MAX_KEPT));
      this.uploads = this.uploads.filter((u) => !drop.has(u));
    }
    const snapshot = `${JSON.stringify(this.uploads, null, 2)}\n`;
    const file = this.options.queueFile;
    this.saving = this.saving
      .then(async () => {
        await writeFile(`${file}.tmp`, snapshot, 'utf8');
        await rename(`${file}.tmp`, file);
      })
      .catch((error: unknown) => this.log(`Could not save the upload queue: ${String(error)}`));
  }
}

function isRideUpload(value: unknown): value is RideUpload {
  const u = value as Partial<RideUpload> | null;
  return (
    !!u &&
    typeof u.path === 'string' &&
    typeof u.fileName === 'string' &&
    typeof u.attempts === 'number' &&
    (u.pairedEventId === undefined || Number.isInteger(u.pairedEventId)) &&
    (u.state === 'pending' ||
      u.state === 'uploading' ||
      u.state === 'uploaded' ||
      u.state === 'failed')
  );
}
