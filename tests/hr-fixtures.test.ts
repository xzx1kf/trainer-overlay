import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeHeartRateMeasurement, Emitter, HeartRateMonitor, type DataLike } from '../src/core';
import { fromHex } from '../src/core/protocols/fec/test-helpers';

interface Fixture {
  notifications: { heartRateMeasurement: { t: number; hex: string }[] };
}

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/ble/polar-h10-contact-loss.json', import.meta.url), 'utf8'),
) as Fixture;
const notifications = fixture.notifications.heartRateMeasurement;

describe('Polar H10 capture', () => {
  it('decodes every notification', () => {
    for (const { hex } of notifications) {
      expect(decodeHeartRateMeasurement(fromHex(hex)).ok, hex).toBe(true);
    }
  });

  it('never reports sensor contact, so contact has to come from RR intervals', () => {
    for (const { hex } of notifications) {
      const result = decodeHeartRateMeasurement(fromHex(hex));
      expect(result.ok && result.measurement.contact, hex).toBeUndefined();
    }
  });

  it('shows -- within seconds of the strap coming off, not when the strap sends 0', async () => {
    let clock = 0;
    const bytes = new Emitter<DataLike>();
    const monitor = new HeartRateMonitor(
      {
        deviceName: 'Polar H10',
        connect: () => Promise.resolve(),
        reconnect: () => Promise.resolve(),
        disconnect: () => Promise.resolve(),
        onNotification: (listener) => bytes.on(listener),
        onDisconnected: () => () => {},
      },
      { now: () => clock, log: () => {} },
    );
    const bySecond = new Map<number, number | null>();
    monitor.onReading((r) => bySecond.set(r.timestamp / 1000, r.bpm));
    await monitor.connect();
    for (const { t, hex } of notifications) {
      clock = t * 1000;
      bytes.emit(fromHex(hex));
    }

    const at = (from: number, to: number) =>
      [...bySecond].filter(([t]) => t >= from && t <= to).map(([, bpm]) => bpm);

    // On skin: a reading every second (after the first two beats).
    expect(at(1, 63).every((bpm) => bpm !== null && bpm >= 50 && bpm <= 55)).toBe(true);
    // Lifted off at ~60 s: the strap repeats 51 bpm until 86 s, then sends 0.
    // We show nothing from 64 s, including through the stray beat at 66 s.
    expect(at(64, 97).every((bpm) => bpm === null)).toBe(true);
    // Back on and settled: readings again.
    expect(at(114, 126).every((bpm) => bpm !== null)).toBe(true);
  });
});
