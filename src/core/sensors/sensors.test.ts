import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataLike } from '../protocols/fec/frame';
import { fromHex } from '../protocols/fec/test-helpers';
import { Emitter } from '../trainer/emitter';
import type { ConnectionState } from '../trainer/trainer';
import {
  HeartRateMonitor,
  type HeartRateReading,
  type HeartRateTransport,
} from './heart-rate-monitor';
import { mergeLiveData } from './live-data';

class FakeTransport implements HeartRateTransport {
  deviceName: string | undefined = 'Polar H10 1A2B3C4D';
  connectError: Error | undefined;
  failReconnects = 0;
  private readonly notifications = new Emitter<DataLike>();
  private readonly drops = new Emitter<void>();

  connect = vi.fn(() =>
    this.connectError ? Promise.reject(this.connectError) : Promise.resolve(),
  );
  reconnect = vi.fn(() => {
    if (this.failReconnects > 0) {
      this.failReconnects--;
      return Promise.reject(new Error('out of range'));
    }
    return Promise.resolve();
  });
  disconnect = vi.fn(() => Promise.resolve());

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

function setup(options: { maxReconnectAttempts?: number } = {}) {
  const transport = new FakeTransport();
  const logs: string[] = [];
  let clock = 0;
  const monitor = new HeartRateMonitor(transport, {
    reconnectDelaysMs: [100, 200],
    now: () => clock,
    log: (m) => logs.push(m),
    ...options,
  });
  const states: ConnectionState[] = [];
  const readings: HeartRateReading[] = [];
  monitor.onStateChange((s) => states.push(s));
  monitor.onReading((r) => readings.push(r));
  return {
    transport,
    monitor,
    states,
    readings,
    logs,
    setClock: (ms: number) => (clock = ms),
  };
}

describe('HeartRateMonitor', () => {
  it('connects and names itself after the device', async () => {
    const { monitor, states } = setup();
    expect(monitor.name).toBe('Polar H10 1A2B3C4D');
    await monitor.connect();
    expect(monitor.state).toBe('connected');
    expect(states).toEqual(['connecting', 'connected']);
  });

  it('falls back to a generic name before a device is chosen', () => {
    const { monitor, transport } = setup();
    transport.deviceName = undefined;
    expect(monitor.name).toBe('Heart rate monitor');
  });

  it('goes back to disconnected when connecting fails (e.g. picker cancelled)', async () => {
    const { monitor, transport, states } = setup();
    transport.connectError = new Error('User cancelled');
    await expect(monitor.connect()).rejects.toThrow('User cancelled');
    expect(states).toEqual(['connecting', 'disconnected']);
  });

  it('emits readings with the time they arrived', async () => {
    const { monitor, transport, readings, setClock } = setup();
    await monitor.connect();
    setClock(1234);
    transport.notify('16 8c 00 04'); // 140 bpm, contact, one RR
    expect(readings).toEqual([{ timestamp: 1234, bpm: 140 }]);
  });

  it('reports no reading without skin contact or at 0 bpm', async () => {
    const { monitor, transport, readings } = setup();
    await monitor.connect();
    transport.notify('04 48'); // contact supported, not detected
    transport.notify('00 00'); // 0 bpm
    expect(readings.map((r) => r.bpm)).toEqual([null, null]);
  });

  it('logs and skips malformed notifications', async () => {
    const { monitor, transport, readings, logs } = setup();
    await monitor.connect();
    transport.notify('01 48');
    expect(readings).toEqual([]);
    expect(logs[0]).toMatch(/^Ignored heart rate notification/);
  });

  it('reconnects after a dropout, backing off', async () => {
    const { monitor, transport, states } = setup();
    await monitor.connect();
    transport.failReconnects = 2;
    transport.drop();
    expect(monitor.state).toBe('connecting');
    await vi.advanceTimersByTimeAsync(100); // attempt 1 fails
    await vi.advanceTimersByTimeAsync(200); // attempt 2 fails
    await vi.advanceTimersByTimeAsync(200); // attempt 3 succeeds
    expect(transport.reconnect).toHaveBeenCalledTimes(3);
    expect(monitor.state).toBe('connected');
    expect(states).toEqual(['connecting', 'connected', 'connecting', 'connected']);
  });

  it('gives up after the maximum number of attempts', async () => {
    const { monitor, transport, logs } = setup({ maxReconnectAttempts: 2 });
    await monitor.connect();
    transport.failReconnects = 99;
    transport.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(transport.reconnect).toHaveBeenCalledTimes(2);
    expect(monitor.state).toBe('disconnected');
    expect(logs.at(-1)).toMatch(/^Giving up after 2 reconnect attempts/);
  });

  it('stops reconnecting when disconnected on purpose', async () => {
    const { monitor, transport } = setup();
    await monitor.connect();
    transport.failReconnects = 99;
    transport.drop();
    await monitor.disconnect();
    await vi.advanceTimersByTimeAsync(5000);
    expect(transport.reconnect).not.toHaveBeenCalled();
    expect(monitor.state).toBe('disconnected');
    expect(transport.disconnect).toHaveBeenCalledOnce();
  });

  it('ignores a drop that happens while not connected', async () => {
    const { monitor, transport, states } = setup();
    transport.drop();
    expect(states).toEqual([]);
    expect(monitor.state).toBe('disconnected');
  });
});

describe('mergeLiveData', () => {
  const trainer = { timestamp: 1000, powerW: 180, cadenceRpm: 90 };

  it('is null with nothing to show', () => {
    expect(mergeLiveData(null, null, 1000)).toBeNull();
    expect(mergeLiveData(null, { timestamp: 900, bpm: null }, 1000)).toBeNull();
  });

  it('passes trainer data through', () => {
    expect(mergeLiveData(trainer, null, 1000)).toEqual({
      timestamp: 1000,
      powerTimestamp: 1000,
      powerW: 180,
      cadenceRpm: 90,
    });
  });

  it('adds a fresh strap reading', () => {
    expect(mergeLiveData(trainer, { timestamp: 1200, bpm: 142 }, 1300)).toEqual({
      timestamp: 1200,
      powerTimestamp: 1000,
      powerW: 180,
      cadenceRpm: 90,
      heartRateBpm: 142,
    });
  });

  it('shows HR without a trainer', () => {
    expect(mergeLiveData(null, { timestamp: 500, bpm: 120 }, 600)).toEqual({
      timestamp: 500,
      heartRateBpm: 120,
    });
  });

  it('drops a stale or contact-less strap reading', () => {
    expect(mergeLiveData(trainer, { timestamp: 0, bpm: 142 }, 6000)?.heartRateBpm).toBeUndefined();
    expect(
      mergeLiveData(trainer, { timestamp: 1000, bpm: null }, 1000)?.heartRateBpm,
    ).toBeUndefined();
    // Exactly at the limit still counts.
    expect(mergeLiveData(trainer, { timestamp: 1000, bpm: 142 }, 6000)?.heartRateBpm).toBe(142);
  });

  it('prefers the strap over HR from the trainer, falling back to the trainer', () => {
    const withHr = { ...trainer, heartRateBpm: 100 };
    expect(mergeLiveData(withHr, { timestamp: 1000, bpm: 150 }, 1000)?.heartRateBpm).toBe(150);
    expect(mergeLiveData(withHr, { timestamp: 0, bpm: 150 }, 9000)?.heartRateBpm).toBe(100);
    expect(mergeLiveData(withHr, null, 1000)?.heartRateBpm).toBe(100);
  });
});
