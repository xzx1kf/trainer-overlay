/**
 * The bits of the intervals.icu API the app uses, with a personal API key.
 *
 * - Auth: HTTP Basic, username "API_KEY", password = the key. Athlete id "0"
 *   means "the athlete this key belongs to".
 * - Upload: POST /api/v1/athlete/0/activities, multipart field "file",
 *   query `device_name` for the device intervals.icu shows (it otherwise
 *   reads the file's manufacturer, "DEVELOPMENT" for this app).
 *   intervals.icu de-duplicates by a hash of the file: 201 = created,
 *   200 = all duplicates.
 *   Query `paired_event_id` links the ride to the planned workout it was for.
 * - Test a key: GET /api/v1/athlete/0 → { id, name }.
 * - Planned workouts (#48): GET /api/v1/athlete/0/events with `oldest` and
 *   `newest` (local dates, inclusive), `category=WORKOUT` and `resolve=true`
 *   (adds `_power` / `_hr` in watts and bpm to each step of `workout_doc`).
 *
 * Source: the intervals.icu API docs (OpenAPI spec at /api/v1/docs) and the
 * "API access to Intervals.icu" forum guide.
 */

export const INTERVALS_BASE_URL = 'https://intervals.icu';

/** The device name uploaded rides show on intervals.icu. */
export const INTERVALS_DEVICE_NAME = 'Trainer Overlay';

export type IntervalsErrorKind =
  /** The key was refused (401/403): retrying won't help until it changes. */
  | 'auth'
  /** Too many requests (429); `retryAfterSec` says how long to wait. */
  | 'rate-limit'
  /** No connection, DNS, timeout. */
  | 'network'
  /** intervals.icu had a problem (5xx), or answered with something unexpected. */
  | 'server';

export class IntervalsError extends Error {
  override readonly name = 'IntervalsError';
  constructor(
    readonly kind: IntervalsErrorKind,
    message: string,
    readonly retryAfterSec?: number,
  ) {
    super(message);
  }

  /** Worth trying again later without the rider doing anything. */
  get retryable(): boolean {
    return this.kind !== 'auth';
  }
}

export interface IntervalsAthlete {
  id: string;
  name: string;
}

export interface UploadResult {
  /** Activity ids, e.g. "i217824114". Usually one. */
  activityIds: string[];
  /** False when intervals.icu already had this exact file. */
  created: boolean;
}

export interface IntervalsClientOptions {
  fetch?: typeof fetch;
  /** Generic client name, e.g. "trainer-overlay/0.1.0". No personal details. */
  userAgent: string;
  baseUrl?: string;
  /** Give up on a request after this long. Default 30 s. */
  timeoutMs?: number;
}

/** Link to view an activity on the intervals.icu website. */
export function activityUrl(activityId: string, baseUrl = INTERVALS_BASE_URL): string {
  return `${baseUrl}/activities/${encodeURIComponent(activityId)}`;
}

export class IntervalsClient {
  private readonly fetch: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly options: IntervalsClientOptions) {
    this.fetch = options.fetch ?? fetch;
    this.baseUrl = options.baseUrl ?? INTERVALS_BASE_URL;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  /** Check a key and find out whose it is. */
  async getAthlete(apiKey: string): Promise<IntervalsAthlete> {
    const body = await this.request(apiKey, '/api/v1/athlete/0', { method: 'GET' });
    const { id, name } = (body ?? {}) as Record<string, unknown>;
    if (typeof id !== 'string' && typeof id !== 'number') {
      throw new IntervalsError('server', 'intervals.icu sent an unexpected athlete record');
    }
    return { id: String(id), name: typeof name === 'string' && name ? name : String(id) };
  }

  /**
   * Planned workouts between two local dates (yyyy-MM-dd, inclusive), with
   * their targets resolved. The reply is returned as sent: parse it with
   * `parsePlannedEvents`.
   */
  async listPlannedEvents(apiKey: string, oldest: string, newest: string): Promise<unknown> {
    const query = new URLSearchParams({ oldest, newest, category: 'WORKOUT', resolve: 'true' });
    return this.request(apiKey, `/api/v1/athlete/0/events?${query}`, { method: 'GET' });
  }

  /**
   * Upload a .fit file as a new activity, paired with the planned workout
   * (`pairedEventId`, an intervals.icu event id) when it was ridden from one.
   */
  async uploadFit(
    apiKey: string,
    bytes: Uint8Array,
    fileName: string,
    pairedEventId?: number,
  ): Promise<UploadResult> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)]), fileName);
    const query = new URLSearchParams({ device_name: INTERVALS_DEVICE_NAME });
    if (pairedEventId !== undefined) query.set('paired_event_id', String(pairedEventId));
    const { body, status } = await this.requestWithStatus(
      apiKey,
      `/api/v1/athlete/0/activities?${query}`,
      { method: 'POST', body: form },
    );
    const activities = (body as { activities?: unknown } | null)?.activities;
    const activityIds = Array.isArray(activities)
      ? activities
          .map((a) => (a as { id?: unknown }).id)
          .filter((id): id is string | number => typeof id === 'string' || typeof id === 'number')
          .map(String)
      : [];
    // The response's top-level "id" isn't documented as an activity id, so it's not used.
    return { activityIds, created: status === 201 };
  }

  private async request(apiKey: string, path: string, init: RequestInit): Promise<unknown> {
    return (await this.requestWithStatus(apiKey, path, init)).body;
  }

  private async requestWithStatus(
    apiKey: string,
    path: string,
    init: RequestInit,
  ): Promise<{ status: number; body: unknown }> {
    const auth = `Basic ${btoa(`API_KEY:${apiKey}`)}`;
    let response: Response;
    try {
      response = await this.fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: auth,
          'User-Agent': this.options.userAgent,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new IntervalsError('network', `Could not reach intervals.icu (${describe(error)})`);
    }

    if (response.status === 401 || response.status === 403) {
      throw new IntervalsError('auth', 'intervals.icu did not accept the API key');
    }
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('Retry-After'));
      throw new IntervalsError(
        'rate-limit',
        'intervals.icu says too many requests; trying again later',
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
      );
    }
    if (!response.ok) {
      throw new IntervalsError('server', `intervals.icu answered ${response.status}`);
    }
    const text = await response.text();
    try {
      return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
    } catch {
      throw new IntervalsError('server', 'intervals.icu sent a reply that is not JSON');
    }
  }
}

function describe(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    return cause instanceof Error ? `${error.message}: ${cause.message}` : error.message;
  }
  return String(error);
}
