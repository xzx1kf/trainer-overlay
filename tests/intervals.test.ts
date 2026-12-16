import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activityUrl, IntervalsClient, IntervalsError } from '../src/main/intervals/client';
import { KeyStore, type KeyCrypto } from '../src/main/intervals/key-store';
import { Uploader, type RideUpload } from '../src/main/intervals/uploader';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'intervals-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const KEY = 'test-key-123';

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

describe('IntervalsClient', () => {
  function client(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return Promise.resolve(respond(String(url), init ?? {}));
    }) as unknown as typeof globalThis.fetch;
    return { api: new IntervalsClient({ fetch, userAgent: 'trainer-overlay/0.0.0' }), calls };
  }

  it('authenticates with Basic API_KEY:<key> and a generic user agent', async () => {
    const { api, calls } = client(() => json(200, { id: 'i42', name: 'Test Rider' }));
    expect(await api.getAthlete(KEY)).toEqual({ id: 'i42', name: 'Test Rider' });
    expect(calls[0]!.url).toBe('https://intervals.icu/api/v1/athlete/0');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers['Authorization']).toBe(`Basic ${btoa(`API_KEY:${KEY}`)}`);
    expect(headers['User-Agent']).toBe('trainer-overlay/0.0.0');
  });

  it('uploads the file as multipart field "file", names the device and reads the activity ids', async () => {
    const { api, calls } = client(() =>
      json(201, {
        icu_athlete_id: 'i42',
        id: 'x',
        activities: [{ icu_athlete_id: 'i42', id: 'i9001' }],
      }),
    );
    const bytes = new Uint8Array([14, 0x20, 0, 0]);
    expect(await api.uploadFit(KEY, bytes, 'ride.fit')).toEqual({
      activityIds: ['i9001'],
      created: true,
    });
    expect(calls[0]!.url).toBe(
      'https://intervals.icu/api/v1/athlete/0/activities?device_name=Trainer+Overlay',
    );
    expect(calls[0]!.init.method).toBe('POST');
    const form = calls[0]!.init.body as FormData;
    const file = form.get('file') as File;
    expect(file.name).toBe('ride.fit');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
  });

  it('pairs an upload with the planned workout it was ridden from', async () => {
    const { api, calls } = client(() => json(201, { activities: [{ id: 'i9002' }] }));
    await api.uploadFit(KEY, new Uint8Array(1), 'r.fit', 151101053);
    expect(calls[0]!.url).toBe(
      'https://intervals.icu/api/v1/athlete/0/activities?device_name=Trainer+Overlay&paired_event_id=151101053',
    );
  });

  it('lists planned workouts between two dates with resolved targets', async () => {
    const reply = [{ id: 1, category: 'WORKOUT' }];
    const { api, calls } = client(() => json(200, reply));
    expect(await api.listPlannedEvents(KEY, '2026-12-16', '2026-12-22')).toEqual(reply);
    expect(calls[0]!.url).toBe(
      'https://intervals.icu/api/v1/athlete/0/events?oldest=2026-12-16&newest=2026-12-22&category=WORKOUT&resolve=true',
    );
    expect(calls[0]!.init.method).toBe('GET');
  });

  it('reports a duplicate upload (200) as not created', async () => {
    const { api } = client(() => json(200, { activities: [{ id: 'i9001' }] }));
    expect(await api.uploadFit(KEY, new Uint8Array(1), 'r.fit')).toEqual({
      activityIds: ['i9001'],
      created: false,
    });
  });

  it.each([
    [401, 'auth', false],
    [403, 'auth', false],
    [500, 'server', true],
  ] as const)('turns %s into a %s error (retryable: %s)', async (status, kind, retryable) => {
    const { api } = client(() => json(status, {}));
    const error = await api.getAthlete(KEY).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IntervalsError);
    expect((error as IntervalsError).kind).toBe(kind);
    expect((error as IntervalsError).retryable).toBe(retryable);
  });

  it('passes on Retry-After for 429', async () => {
    const { api } = client(() => json(429, {}, { 'Retry-After': '120' }));
    const error = (await api.getAthlete(KEY).catch((e: unknown) => e)) as IntervalsError;
    expect([error.kind, error.retryAfterSec]).toEqual(['rate-limit', 120]);
  });

  it('turns a failed connection into a network error', async () => {
    const { api } = client(() => Promise.reject(new TypeError('fetch failed')));
    const error = (await api.getAthlete(KEY).catch((e: unknown) => e)) as IntervalsError;
    expect(error.kind).toBe('network');
    expect(error.message).toMatch(/^Could not reach intervals.icu/);
  });

  it('rejects an unexpected athlete record', async () => {
    const { api } = client(() => json(200, { hello: 1 }));
    await expect(api.getAthlete(KEY)).rejects.toThrow('unexpected athlete record');
  });

  it('links to an activity on the website', () => {
    expect(activityUrl('i9001')).toBe('https://intervals.icu/activities/i9001');
  });
});

describe('KeyStore', () => {
  // A stand-in for safeStorage: reversible, and visibly not the plain key.
  const crypto: KeyCrypto = {
    isAvailable: () => true,
    encrypt: (plain) => new TextEncoder().encode([...plain].reverse().join('')),
    decrypt: (cipher) => [...new TextDecoder().decode(cipher)].reverse().join(''),
  };

  it('stores the key encrypted, with whose it is', async () => {
    const store = new KeyStore(join(dir, 'key.json'), crypto);
    expect(await store.key()).toBeNull();
    await store.save(KEY, { athleteId: 'i42', athleteName: 'Test Rider' });
    expect(await store.key()).toBe(KEY);
    expect(await store.account()).toEqual({ athleteId: 'i42', athleteName: 'Test Rider' });
    expect(await readFile(join(dir, 'key.json'), 'utf8')).not.toContain(KEY);
  });

  it('forgets the key', async () => {
    const store = new KeyStore(join(dir, 'key.json'), crypto);
    await store.save(KEY, { athleteId: 'i42', athleteName: 'T' });
    await store.clear();
    expect(await store.key()).toBeNull();
    expect(await store.account()).toBeNull();
  });

  it('refuses to store the key when the OS cannot protect it', async () => {
    const store = new KeyStore(join(dir, 'key.json'), { ...crypto, isAvailable: () => false });
    await expect(store.save(KEY, { athleteId: 'i42', athleteName: 'T' })).rejects.toThrow(
      'cannot store the key securely',
    );
  });

  it('treats an undecryptable or damaged file as no key', async () => {
    const path = join(dir, 'key.json');
    const store = new KeyStore(path, {
      ...crypto,
      decrypt: () => {
        throw new Error('wrong user');
      },
    });
    await store.save(KEY, { athleteId: 'i42', athleteName: 'T' });
    expect(await store.key()).toBeNull();
    await writeFile(path, '{ broken', 'utf8');
    expect(await new KeyStore(path, crypto).account()).toBeNull();
  });
});

describe('Uploader', () => {
  /** Fake timers we fire by hand, and a fake clock. */
  function setup(
    upload: (
      key: string,
      bytes: Uint8Array,
      name: string,
    ) => Promise<{ activityIds: string[]; created: boolean }>,
    options: { key?: string | null; files?: Record<string, Uint8Array> } = {},
  ) {
    let clock = 1_000_000;
    const timers: { run: () => void; at: number }[] = [];
    const changes: RideUpload[] = [];
    const uploadFit = vi.fn(upload);
    const files = options.files ?? {
      'C:/rides/a.fit': new Uint8Array([1]),
      'C:/rides/b.fit': new Uint8Array([2]),
    };
    const make = () =>
      new Uploader({
        client: { uploadFit },
        apiKey: () => Promise.resolve(options.key === undefined ? KEY : options.key),
        queueFile: join(dir, 'uploads.json'),
        readFile: (path) =>
          files[path] ? Promise.resolve(files[path]) : Promise.reject(new Error('ENOENT')),
        now: () => clock,
        setTimer: (run, ms) => {
          const t = { run, at: clock + ms };
          timers.push(t);
          return t;
        },
        clearTimer: (t) => {
          const i = timers.indexOf(t as (typeof timers)[number]);
          if (i >= 0) timers.splice(i, 1);
        },
        retryDelaysMs: [60_000, 300_000],
        onChange: (u) => changes.push(u),
        log: () => {},
      });
    const uploader = make();
    /** Move the clock on and fire any timers that are due. */
    const advance = async (ms: number) => {
      clock += ms;
      for (const t of timers.filter((x) => x.at <= clock)) {
        timers.splice(timers.indexOf(t), 1);
        t.run();
      }
      await uploader.whenIdle();
    };
    return { uploader, uploadFit, changes, advance, make, timers };
  }
  const settle = () => new Promise((r) => setTimeout(r, 10));

  it('uploads a saved ride and records the activity', async () => {
    const { uploader, uploadFit, changes } = setup(() =>
      Promise.resolve({ activityIds: ['i9001'], created: true }),
    );
    uploader.enqueue('C:/rides/a.fit', 'a.fit');
    await uploader.whenIdle();
    // Not ridden from a planned workout: no pairing.
    expect(uploadFit).toHaveBeenCalledWith(KEY, new Uint8Array([1]), 'a.fit', undefined);
    expect(changes.map((c) => c.state)).toEqual(['pending', 'uploading', 'uploaded']);
    expect(uploader.status('C:/rides/a.fit')).toMatchObject({
      state: 'uploaded',
      activityIds: ['i9001'],
      duplicate: false,
      attempts: 1,
    });
  });

  it('uploads a ride paired with its planned workout, also after a restart', async () => {
    const { uploadFit, make } = setup(() => Promise.reject(new IntervalsError('network', 'down')));
    const first = make();
    first.enqueue('C:/rides/a.fit', 'a.fit', 151101053);
    await first.whenIdle();
    expect(uploadFit).toHaveBeenLastCalledWith(KEY, new Uint8Array([1]), 'a.fit', 151101053);
    first.dispose();
    // The queue file keeps the pairing for the next run.
    const second = make();
    await second.load();
    await second.whenIdle();
    expect(uploadFit).toHaveBeenCalledTimes(2);
    expect(uploadFit).toHaveBeenLastCalledWith(KEY, new Uint8Array([1]), 'a.fit', 151101053);
    second.dispose();
  });

  it('never uploads the same ride twice', async () => {
    const { uploader, uploadFit } = setup(() =>
      Promise.resolve({ activityIds: ['i9001'], created: true }),
    );
    uploader.enqueue('C:/rides/a.fit', 'a.fit');
    await uploader.whenIdle();
    uploader.enqueue('C:/rides/a.fit', 'a.fit');
    uploader.retry('C:/rides/a.fit');
    await uploader.whenIdle();
    expect(uploadFit).toHaveBeenCalledTimes(1);
  });

  it('uploads one ride at a time, in order', async () => {
    const order: string[] = [];
    const { uploader } = setup(async (_k, _b, name) => {
      order.push(`start ${name}`);
      await settle();
      order.push(`end ${name}`);
      return { activityIds: [name], created: true };
    });
    uploader.enqueue('C:/rides/a.fit', 'a.fit');
    uploader.enqueue('C:/rides/b.fit', 'b.fit');
    await uploader.whenIdle();
    expect(order).toEqual(['start a.fit', 'end a.fit', 'start b.fit', 'end b.fit']);
  });

  it('retries a network failure with back-off, then succeeds', async () => {
    let calls = 0;
    const { uploader, uploadFit, advance } = setup(() => {
      calls++;
      return calls < 3
        ? Promise.reject(new IntervalsError('network', 'Could not reach intervals.icu'))
        : Promise.resolve({ activityIds: ['i1'], created: true });
    });
    uploader.enqueue('C:/rides/a.fit', 'a.fit');
    await uploader.whenIdle();
    expect(uploader.status('C:/rides/a.fit')).toMatchObject({
      state: 'failed',
      willRetry: true,
      error: 'Could not reach intervals.icu',
    });
    await advance(59_000);
    expect(uploadFit).toHaveBeenCalledTimes(1);
    await advance(1_000); // 1 min: second try fails
    expect(uploadFit).toHaveBeenCalledTimes(2);
    await advance(300_000); // 5 min: third try works
    expect(uploader.status('C:/rides/a.fit')?.state).toBe('uploaded');
  });

  it('waits at least as long as Retry-After asks', async () => {
    const { uploader, advance, uploadFit } = setup(() =>
      Promise.reject(new IntervalsError('rate-limit', 'too many', 600)),
    );
    uploader.enqueue('C:/rides/a.fit', 'a.fit');
    await uploader.whenIdle();
    await advance(300_000);
    expect(uploadFit).toHaveBeenCalledTimes(1);
    await advance(300_000);
    expect(uploadFit).toHaveBeenCalledTimes(2);
  });

  it('does not retry by itself when the key is refused or missing', async () => {
    const refused = setup(() => Promise.reject(new IntervalsError('auth', 'refused')));
    refused.uploader.enqueue('C:/rides/a.fit', 'a.fit');
    await refused.uploader.whenIdle();
    expect(refused.uploader.status('C:/rides/a.fit')).toMatchObject({
      state: 'failed',
      willRetry: false,
    });
    expect(refused.timers).toHaveLength(0);

    const noKey = setup(() => Promise.resolve({ activityIds: [], created: true }), { key: null });
    noKey.uploader.enqueue('C:/rides/a.fit', 'a.fit');
    await noKey.uploader.whenIdle();
    expect(noKey.uploadFit).not.toHaveBeenCalled();
    expect(noKey.uploader.status('C:/rides/a.fit')).toMatchObject({
      state: 'failed',
      willRetry: false,
      error: 'No intervals.icu API key is set',
    });
  });

  it('does not retry a ride whose file has gone', async () => {
    const { uploader } = setup(() => Promise.resolve({ activityIds: [], created: true }), {
      files: {},
    });
    uploader.enqueue('C:/rides/gone.fit', 'gone.fit');
    await uploader.whenIdle();
    expect(uploader.status('C:/rides/gone.fit')).toMatchObject({
      state: 'failed',
      willRetry: false,
      error: 'The ride file is no longer there',
    });
  });

  it('retries failed uploads when asked, or all of them after a new key', async () => {
    let ok = false;
    const { uploader, uploadFit } = setup(() =>
      ok
        ? Promise.resolve({ activityIds: ['i1'], created: true })
        : Promise.reject(new IntervalsError('auth', 'refused')),
    );
    uploader.enqueue('C:/rides/a.fit', 'a.fit');
    uploader.enqueue('C:/rides/b.fit', 'b.fit');
    await uploader.whenIdle();
    ok = true;
    uploader.retry('C:/rides/a.fit');
    await uploader.whenIdle();
    expect(uploader.status('C:/rides/a.fit')?.state).toBe('uploaded');
    expect(uploader.status('C:/rides/b.fit')?.state).toBe('failed');
    uploader.retryAll();
    await uploader.whenIdle();
    expect(uploader.status('C:/rides/b.fit')?.state).toBe('uploaded');
    expect(uploadFit).toHaveBeenCalledTimes(4);
  });

  it('picks up unfinished uploads after a restart, but not finished ones', async () => {
    let ok = false;
    const first = setup(() =>
      ok
        ? Promise.resolve({ activityIds: ['i1'], created: true })
        : Promise.reject(new IntervalsError('network', 'offline')),
    );
    first.uploader.enqueue('C:/rides/a.fit', 'a.fit');
    await first.uploader.whenIdle();
    first.uploader.dispose();
    await first.uploader.flush();

    // Next run, online again: the failed upload goes through straight away.
    ok = true;
    const second = first.make();
    await second.load();
    await second.whenIdle();
    expect(second.status('C:/rides/a.fit')?.state).toBe('uploaded');
    await second.flush();

    // And the run after that doesn't send it again.
    const third = first.make();
    await third.load();
    await third.whenIdle();
    expect(first.uploadFit).toHaveBeenCalledTimes(2);
    expect(third.status('C:/rides/a.fit')?.state).toBe('uploaded');
  });

  it('whenIdle resolves straight away with nothing to do', async () => {
    const { uploader } = setup(() => Promise.resolve({ activityIds: [], created: true }));
    await expect(uploader.whenIdle()).resolves.toBeUndefined();
  });

  it('starts with an empty queue when the file is missing or damaged', async () => {
    await writeFile(join(dir, 'uploads.json'), 'nonsense', 'utf8');
    const { uploader, uploadFit } = setup(() =>
      Promise.resolve({ activityIds: [], created: true }),
    );
    await uploader.load();
    await uploader.whenIdle();
    expect(uploadFit).not.toHaveBeenCalled();
  });
});
