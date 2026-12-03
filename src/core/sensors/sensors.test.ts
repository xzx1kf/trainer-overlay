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
    transport.notify('06 8c'); // 140 bpm, contact detected, no RR intervals
    expect(readings).toEqual([{ timestamp: 1234, bpm: 140 }]);
  });

  describe('contact from RR intervals (straps without contact flags, like the H10)', () => {
    // 0x0400 = 1024/1024 s = 1000 ms: a believable beat. 0x1dcc ≈ 7.4 s: off-skin noise.
    const BEAT = '10 3c 00 04';
    const NO_BEAT = '00 3c';
    const NOISE = '10 3c cc 1d';

    async function strap() {
      const s = setup();
      await s.monitor.connect();
      const at = (sec: number, hex: string) => {
        s.setClock(sec * 1000);
        s.transport.notify(hex);
      };
      return { ...s, at, bpm: () => s.readings.at(-1)?.bpm };
    }

    it('needs two recent beats before it trusts the bpm', async () => {
      const { at, bpm } = await strap();
      at(0, BEAT);
      expect(bpm()).toBeNull();
      at(1, BEAT);
      expect(bpm()).toBe(60);
      at(2, NO_BEAT); // a second without a beat is normal at low HR
      expect(bpm()).toBe(60);
    });

    it('stops trusting the bpm once beats stop, though the strap repeats it', async () => {
      const { at, bpm } = await strap();
      at(0, BEAT);
      at(1, BEAT);
      at(5, NO_BEAT); // both beats still within 5 s
      expect(bpm()).toBe(60);
      at(6, NO_BEAT); // the beat at 0 s has expired: only one left
      expect(bpm()).toBeNull();
    });

    it('is not fooled by a single stray beat or by implausible intervals', async () => {
      const { at, bpm } = await strap();
      at(0, BEAT);
      at(1, BEAT);
      at(10, NOISE);
      at(11, BEAT);
      at(12, NO_BEAT);
      expect(bpm()).toBeNull();
      at(13, BEAT);
      expect(bpm()).toBe(60);
    });

    it('starts afresh after a reconnect', async () => {
      const { at, bpm, transport } = await strap();
      at(0, BEAT);
      at(1, BEAT);
      transport.drop();
      await vi.advanceTimersByTimeAsync(100);
      at(2, BEAT);
      expect(bpm()).toBeNull();
    });

    it('leaves straps that never send RR intervals alone', async () => {
      const { at, bpm } = await strap();
      at(0, '00 50');
      at(30, '00 50');
      expect(bpm()).toBe(80);
    });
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
