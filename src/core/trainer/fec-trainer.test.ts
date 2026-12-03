import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromHex, toHex } from '../protocols/fec/test-helpers';
import { encodeTargetPower, type DataLike } from '../protocols/fec';
import { Emitter } from './emitter';
import { FecTrainer, type FecTransport } from './fec-trainer';
import type { ConnectionState, TrainerData } from './trainer';

const ERG_100 = 'a4 09 4f 05 31 ff ff ff ff ff 90 01 b8';
const ERG_250 = toHex(encodeTargetPower(250));
const RELEASE = 'a4 09 4f 05 30 ff ff ff ff ff ff 00 d7';
/** 146 W at 90 rpm. */
const PAGE_25 = 'a4 09 4e 05 19 e7 5a b4 49 92 00 30 1d';

class FakeTransport implements FecTransport {
  deviceName: string | undefined = 'Tacx Neo 2 32558';
  readonly writes: string[] = [];
  readonly calls: string[] = [];
  connectError: Error | undefined;
  /** Reconnect fails while this is > 0, counting down. */
  failReconnects = 0;
  writeError: Error | undefined;
  /** The next this-many writes fail, counting down. */
  failNextWrites = 0;
  /** Writes stay pending until released, when set. */
  holdWrites = false;
  private readonly notifications = new Emitter<DataLike>();
  private readonly drops = new Emitter<void>();

  connect = vi.fn(() => {
    this.calls.push('connect');
    return this.connectError ? Promise.reject(this.connectError) : Promise.resolve();
  });
  reconnect = vi.fn(() => {
    this.calls.push('reconnect');
    if (this.failReconnects > 0) {
      this.failReconnects--;
      return Promise.reject(new Error('device unreachable'));
    }
    return Promise.resolve();
  });
  disconnect = vi.fn(() => {
    this.calls.push('disconnect');
    return Promise.resolve();
  });
  write = vi.fn((bytes: Uint8Array) => {
    if (this.writeError) return Promise.reject(this.writeError);
    if (this.failNextWrites > 0) {
      this.failNextWrites--;
      return Promise.reject(
        new Error('NotSupportedError: GATT operation failed for unknown reason.'),
      );
    }
    this.writes.push(toHex(bytes));
    return this.holdWrites ? new Promise<void>(() => {}) : Promise.resolve();
  });

  onNotification(listener: (data: DataLike) => void) {
    return this.notifications.on(listener);
  }
  onDisconnected(listener: () => void) {
    return this.drops.on(listener);
  }

  notify(hex: string) {
    this.notifications.emit(fromHex(hex));
  }
  drop() {
    this.drops.emit();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(options: ConstructorParameters<typeof FecTrainer>[1] = {}) {
  const transport = new FakeTransport();
  const log = vi.fn();
  const trainer = new FecTrainer(transport, { now: () => 1234, log, ...options });
  const states: ConnectionState[] = [];
  const samples: TrainerData[] = [];
  trainer.onStateChange((s) => states.push(s));
  trainer.onData((d) => samples.push(d));
  return { transport, trainer, states, samples, log };
}

async function connected(options?: ConstructorParameters<typeof FecTrainer>[1]) {
  const ctx = setup(options);
  await ctx.trainer.connect();
  return ctx;
}

describe('FecTrainer: connecting', () => {
  it('goes connecting -> connected and takes the device name', async () => {
    const { trainer, states } = setup();
    await trainer.connect();
    expect(states).toEqual(['connecting', 'connected']);
    expect(trainer.name).toBe('Tacx Neo 2 32558');
  });

  it('falls back to a generic name before a device is chosen', () => {
    const { trainer, transport } = setup();
    transport.deviceName = undefined;
    expect(trainer.name).toBe('FE-C trainer');
  });

  it('returns to disconnected and rethrows when connecting fails (e.g. picker cancelled)', async () => {
    const { trainer, transport, states } = setup();
    transport.connectError = new Error('User cancelled the requestDevice() chooser.');
    await expect(trainer.connect()).rejects.toThrow('cancelled');
    expect(states).toEqual(['connecting', 'disconnected']);
  });

  it('does nothing when already connected', async () => {
    const { trainer, transport } = await connected();
    await trainer.connect();
    expect(transport.connect).toHaveBeenCalledTimes(1);
  });
});

describe('FecTrainer: data', () => {
  it('emits power and cadence from page 25', async () => {
    const { transport, samples } = await connected();
    transport.notify(PAGE_25);
    expect(samples).toEqual([{ timestamp: 1234, powerW: 146, cadenceRpm: 90 }]);
  });

  it('leaves out invalid cadence and skips invalid power', async () => {
    const { transport, samples } = await connected();
    transport.notify(withChecksum('a4 09 4e 05 19 01 ff 00 00 64 00 30'));
    transport.notify(withChecksum('a4 09 4e 05 19 02 5a 00 00 ff 0f 30'));
    expect(samples).toEqual([{ timestamp: 1234, powerW: 100 }]);
  });

  it('ignores other pages', async () => {
    const { transport, samples, log } = await connected();
    transport.notify('a4 09 4e 05 10 19 b6 5c 36 22 ff 34 da');
    transport.notify('a4 09 4e 05 50 ff ff 01 59 00 22 0b c7');
    expect(samples).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it('logs and skips a corrupt notification', async () => {
    const { transport, samples, log } = await connected();
    transport.notify('a4 09 4e 05 19 e7 5a b4 49 92 00 30 1e');
    expect(samples).toEqual([]);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^Ignored FE-C notification: Checksum/));
  });

  it('logs a command the trainer rejected, but not passes', async () => {
    const { transport, log } = await connected();
    transport.notify(withChecksum('a4 09 4e 05 47 31 ac 00 ff ff 90 01'));
    expect(log).not.toHaveBeenCalled();
    transport.notify(withChecksum('a4 09 4e 05 47 31 ad 03 ff ff 90 01'));
    expect(log).toHaveBeenCalledWith('Trainer reported "rejected" for command page 49');
  });
});

describe('FecTrainer: target power', () => {
  it('sends page 49 for a target', async () => {
    const { trainer, transport } = await connected();
    await trainer.setTargetPower(100);
    expect(transport.writes).toEqual([ERG_100]);
  });

  it('sends page 48 at 0 % to release ERG', async () => {
    const { trainer, transport } = await connected();
    await trainer.setTargetPower(null);
    expect(transport.writes).toEqual([RELEASE]);
  });

  it('rejects when disconnected, without writing', async () => {
    const { trainer, transport } = setup();
    await expect(trainer.setTargetPower(100)).rejects.toThrow('not connected');
    expect(transport.write).not.toHaveBeenCalled();
  });

  it('rejects invalid watts', async () => {
    const { trainer } = await connected();
    await expect(trainer.setTargetPower(-1)).rejects.toThrow(RangeError);
  });

  it('passes on a write failure', async () => {
    const { trainer, transport } = await connected();
    transport.writeError = new Error('GATT operation failed');
    await expect(trainer.setTargetPower(100)).rejects.toThrow('GATT operation failed');
  });
});

describe('FecTrainer: dropouts', () => {
  it('reconnects with backoff and re-sends the current target', async () => {
    const { trainer, transport, states, log } = await connected({
      reconnectDelaysMs: [1000, 2000],
    });
    await trainer.setTargetPower(250);
    transport.failReconnects = 2;

    transport.drop();
    expect(trainer.state).toBe('connecting');
    expect(log).toHaveBeenCalledWith('Connection lost, reconnecting');

    await vi.advanceTimersByTimeAsync(999);
    expect(transport.reconnect).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1); // attempt 1 at 1 s: fails
    expect(transport.reconnect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000); // attempt 2 at +2 s: fails
    expect(transport.reconnect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000); // last delay repeats; attempt 3 succeeds

    expect(transport.reconnect).toHaveBeenCalledTimes(3);
    expect(transport.connect).toHaveBeenCalledTimes(1); // no picker again
    expect(trainer.state).toBe('connected');
    expect(states).toEqual(['connecting', 'connected', 'connecting', 'connected']);
    expect(transport.writes).toEqual([ERG_250, ERG_250]);
  });

  it('re-sends a release if that was the last command', async () => {
    const { trainer, transport } = await connected({ reconnectDelaysMs: [100] });
    await trainer.setTargetPower(100);
    await trainer.setTargetPower(null);
    transport.drop();
    await vi.advanceTimersByTimeAsync(100);
    expect(transport.writes).toEqual([ERG_100, RELEASE, RELEASE]);
  });

  it('sends nothing on reconnect if no target was ever set', async () => {
    const { transport } = await connected({ reconnectDelaysMs: [100] });
    transport.drop();
    await vi.advanceTimersByTimeAsync(100);
    expect(transport.writes).toEqual([]);
  });

  it('remembers a target set during the dropout and sends it once back', async () => {
    const { trainer, transport } = await connected({ reconnectDelaysMs: [1000] });
    await trainer.setTargetPower(100);
    transport.drop();
    await trainer.setTargetPower(250);
    expect(transport.writes).toEqual([ERG_100]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(transport.writes).toEqual([ERG_100, ERG_250]);
  });

  it('gives up after maxReconnectAttempts', async () => {
    const { trainer, transport, log } = await connected({
      reconnectDelaysMs: [100],
      maxReconnectAttempts: 3,
    });
    transport.failReconnects = 99;
    transport.drop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(transport.reconnect).toHaveBeenCalledTimes(3);
    expect(trainer.state).toBe('disconnected');
    expect(log).toHaveBeenLastCalledWith(
      'Giving up after 3 reconnect attempts: Error: device unreachable',
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops reconnecting when disconnect() is called during a dropout', async () => {
    const { trainer, transport } = await connected({ reconnectDelaysMs: [1000] });
    await trainer.setTargetPower(100);
    transport.failReconnects = 99;
    transport.drop();
    await trainer.disconnect();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(transport.reconnect).not.toHaveBeenCalled();
    expect(trainer.state).toBe('disconnected');
    // Not connected, so no release write; the link is closed.
    expect(transport.writes).toEqual([ERG_100]);
    expect(transport.disconnect).toHaveBeenCalled();
  });

  it('ignores a dropout event when not connected', () => {
    const { transport, states } = setup();
    transport.drop();
    expect(states).toEqual([]);
  });
});

describe('FecTrainer: disconnecting', () => {
  it('releases ERG, then closes the link', async () => {
    const { trainer, transport, states } = await connected();
    await trainer.setTargetPower(250);
    await trainer.disconnect();
    expect(transport.writes).toEqual([ERG_250, RELEASE]);
    expect(transport.calls.slice(-1)).toEqual(['disconnect']);
    expect(states.at(-1)).toBe('disconnected');
  });

  it('still disconnects when the release write hangs, after trying twice', async () => {
    const { trainer, transport, log } = await connected({ releaseTimeoutMs: 500 });
    transport.holdWrites = true;
    const done = trainer.disconnect();
    await vi.advanceTimersByTimeAsync(500 + 150 + 500);
    await done;
    expect(transport.disconnect).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      'Could not release ERG before disconnecting: Error: timed out after 500 ms',
    );
  });

  it('still disconnects when the release write fails', async () => {
    const { trainer, transport } = await connected();
    transport.writeError = new Error('gone');
    const done = trainer.disconnect();
    await vi.advanceTimersByTimeAsync(150); // the retry's pause
    await done;
    expect(transport.write).toHaveBeenCalledTimes(2);
    expect(transport.disconnect).toHaveBeenCalled();
  });

  it('tries the release again when the first write fails (#43)', async () => {
    const { trainer, transport, log } = await connected();
    await trainer.setTargetPower(250);
    transport.failNextWrites = 1;
    const done = trainer.disconnect();
    await vi.advanceTimersByTimeAsync(150);
    await done;
    expect(transport.writes).toEqual([ERG_250, RELEASE]);
    expect(transport.calls.slice(-1)).toEqual(['disconnect']);
    expect(log).toHaveBeenCalledWith(
      'Releasing ERG failed (attempt 1), trying again: Error: NotSupportedError: GATT operation failed for unknown reason.',
    );
    expect(log).toHaveBeenCalledWith('Released ERG on attempt 2');
  });

  it('gives up after the configured attempts and still disconnects', async () => {
    const { trainer, transport, log } = await connected({ releaseAttempts: 3 });
    transport.failNextWrites = 3;
    const done = trainer.disconnect();
    await vi.advanceTimersByTimeAsync(2 * 150);
    await done;
    expect(transport.write).toHaveBeenCalledTimes(3);
    expect(transport.disconnect).toHaveBeenCalled();
    expect(log).toHaveBeenLastCalledWith(
      'Could not release ERG before disconnecting: Error: NotSupportedError: GATT operation failed for unknown reason.',
    );
  });

  it('forgets the target, so a later reconnect does not re-send it', async () => {
    const { trainer, transport } = await connected({ reconnectDelaysMs: [100] });
    await trainer.setTargetPower(250);
    await trainer.disconnect();
    await trainer.connect();
    transport.drop();
    await vi.advanceTimersByTimeAsync(100);
    expect(transport.writes).toEqual([ERG_250, RELEASE]);
  });
});

function checksum(hex: string): string {
  return fromHex(hex)
    .reduce((x, b) => x ^ b, 0)
    .toString(16)
    .padStart(2, '0');
}

function withChecksum(hex: string): string {
  return `${hex} ${checksum(hex)}`;
}
