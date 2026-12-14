import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SimulatedTrainer, type SimulatedTrainerOptions } from './simulated-trainer';
import type { ConnectionState, TrainerData } from './trainer';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** random() = 0.5 gives zero noise. */
const quiet: SimulatedTrainerOptions = { random: () => 0.5, now: () => Date.now() };

function record(trainer: SimulatedTrainer) {
  const samples: TrainerData[] = [];
  const states: ConnectionState[] = [];
  trainer.onData((d) => samples.push(d));
  trainer.onStateChange((s) => states.push(s));
  return { samples, states };
}

async function connected(options: SimulatedTrainerOptions = {}) {
  const trainer = new SimulatedTrainer({ ...quiet, connectDelayMs: 100, ...options });
  const log = record(trainer);
  const connecting = trainer.connect();
  await vi.advanceTimersByTimeAsync(100);
  await connecting;
  return { trainer, ...log };
}

describe('SimulatedTrainer: connection', () => {
  it('goes disconnected -> connecting -> connected after the delay', async () => {
    const trainer = new SimulatedTrainer({ ...quiet, connectDelayMs: 300 });
    const { states } = record(trainer);
    expect(trainer.state).toBe('disconnected');

    const connecting = trainer.connect();
    expect(trainer.state).toBe('connecting');
    await vi.advanceTimersByTimeAsync(299);
    expect(trainer.state).toBe('connecting');
    await vi.advanceTimersByTimeAsync(1);
    await connecting;

    expect(trainer.state).toBe('connected');
    expect(states).toEqual(['connecting', 'connected']);
  });

  it('shares one connection when connect() is called twice', async () => {
    const trainer = new SimulatedTrainer({ ...quiet, connectDelayMs: 100 });
    const { states } = record(trainer);
    const a = trainer.connect();
    const b = trainer.connect();
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([a, b]);
    await trainer.connect();
    expect(states).toEqual(['connecting', 'connected']);
  });

  it('stops emitting after disconnect', async () => {
    const { trainer, samples, states } = await connected({ intervalMs: 250 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(samples).toHaveLength(4);

    await trainer.disconnect();
    await vi.advanceTimersByTimeAsync(5000);
    expect(samples).toHaveLength(4);
    expect(states.at(-1)).toBe('disconnected');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects a connect() that is still in progress when disconnected', async () => {
    const trainer = new SimulatedTrainer({ ...quiet, connectDelayMs: 300 });
    const connecting = trainer.connect();
    const outcome = expect(connecting).rejects.toThrow(
      'Disconnected before the connection completed',
    );
    await trainer.disconnect();
    await outcome;
    expect(trainer.state).toBe('disconnected');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('can reconnect after disconnecting', async () => {
    const { trainer, states } = await connected();
    await trainer.disconnect();
    const again = trainer.connect();
    await vi.advanceTimersByTimeAsync(100);
    await again;
    expect(states).toEqual(['connecting', 'connected', 'disconnected', 'connecting', 'connected']);
  });

  it('does not emit a state change when disconnecting while already disconnected', async () => {
    const trainer = new SimulatedTrainer(quiet);
    const { states } = record(trainer);
    await trainer.disconnect();
    expect(states).toEqual([]);
  });
});

describe('SimulatedTrainer: data', () => {
  it('emits at the configured rate', async () => {
    const { samples } = await connected({ intervalMs: 250 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(samples).toHaveLength(40); // 4 Hz
  });

  it('defaults to 2 Hz', async () => {
    const { samples } = await connected();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(samples).toHaveLength(20);
  });

  it('timestamps samples with the injected clock', async () => {
    const { samples } = await connected({ intervalMs: 500 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(samples[1]!.timestamp - samples[0]!.timestamp).toBe(500);
  });

  it('converges to the target power', async () => {
    const { trainer, samples } = await connected({ responseTimeMs: 1500 });
    await trainer.setTargetPower(250);
    await vi.advanceTimersByTimeAsync(1500);
    // One time constant: about 63 % of the way from 0.
    expect(samples.at(-1)!.powerW).toBeGreaterThan(140);
    expect(samples.at(-1)!.powerW).toBeLessThan(175);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(samples.at(-1)!.powerW).toBe(250);
  });

  it('moves smoothly, without jumping straight to the target', async () => {
    const { trainer, samples } = await connected();
    await trainer.setTargetPower(300);
    await vi.advanceTimersByTimeAsync(5000);
    const powers = samples.map((s) => s.powerW);
    expect(powers[0]).toBeLessThan(150);
    for (let i = 1; i < powers.length; i++)
      expect(powers[i]).toBeGreaterThanOrEqual(powers[i - 1]!);
  });

  it('follows a step down as well as up', async () => {
    const { trainer, samples } = await connected();
    await trainer.setTargetPower(300);
    await vi.advanceTimersByTimeAsync(15_000);
    await trainer.setTargetPower(120);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(samples.at(-1)!.powerW).toBe(120);
  });

  it('rounds fractional targets', async () => {
    const { trainer, samples } = await connected();
    await trainer.setTargetPower(199.6);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(samples.at(-1)!.powerW).toBe(200);
  });

  it('rides at the free-ride power when ERG is released', async () => {
    const { trainer, samples } = await connected({ freeRidePowerW: 180 });
    await trainer.setTargetPower(300);
    await trainer.setTargetPower(null);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(samples.at(-1)!.powerW).toBe(180);
  });

  it('adds noise within ±noiseW', async () => {
    // Alternate the extremes of random(): -noiseW, then just under +noiseW.
    let calls = 0;
    const { trainer, samples } = await connected({
      noiseW: 5,
      random: () => (calls++ % 2 === 0 ? 0 : 0.999999),
    });
    await trainer.setTargetPower(200);
    await vi.advanceTimersByTimeAsync(30_000);
    const settled = samples.slice(-10).map((s) => s.powerW);
    expect(Math.min(...settled)).toBe(195);
    expect(Math.max(...settled)).toBe(205);
  });

  it('reports cadence and HR as configured', async () => {
    const { trainer, samples } = await connected({ cadenceRpm: 95, heartRateBpm: 140 });
    await vi.advanceTimersByTimeAsync(500);
    expect(samples.at(-1)).toMatchObject({ cadenceRpm: 95, heartRateBpm: 140 });

    trainer.setCadence(null);
    trainer.setHeartRate(null);
    await vi.advanceTimersByTimeAsync(500);
    expect(samples.at(-1)).not.toHaveProperty('cadenceRpm');
    expect(samples.at(-1)).not.toHaveProperty('heartRateBpm');
  });

  it('can simulate a heart rate that follows the power', async () => {
    const { trainer, samples } = await connected({ heartRateBpm: 100, noiseW: 0 });
    trainer.setHeartRate('simulated');
    await vi.advanceTimersByTimeAsync(500);
    expect(samples.at(-1)!.heartRateBpm).toBeCloseTo(100, -1);
    await trainer.setTargetPower(200);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    // The simulated heart's steady rate for 200 W: 60 + 0.45 × 200 = 150 bpm.
    expect(samples.at(-1)!.heartRateBpm).toBeGreaterThanOrEqual(148);
    expect(samples.at(-1)!.heartRateBpm).toBeLessThanOrEqual(150);
    trainer.setHeartRate(null);
    await vi.advanceTimersByTimeAsync(500);
    expect(samples.at(-1)).not.toHaveProperty('heartRateBpm');
  });

  it('has 90 rpm and no HR by default', async () => {
    const { samples } = await connected();
    await vi.advanceTimersByTimeAsync(500);
    expect(samples[0]).toMatchObject({ cadenceRpm: 90 });
    expect(samples[0]).not.toHaveProperty('heartRateBpm');
  });

  it('drops to 0 W without noise when cadence is 0', async () => {
    const { trainer, samples } = await connected({ random: Math.random });
    await trainer.setTargetPower(250);
    await vi.advanceTimersByTimeAsync(10_000);
    trainer.setCadence(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(samples.slice(-5).map((s) => s.powerW)).toEqual([0, 0, 0, 0, 0]);
  });

  it('stops notifying a listener once it unsubscribes', async () => {
    const { trainer } = await connected();
    const listener = vi.fn();
    const unsubscribe = trainer.onData(listener);
    await vi.advanceTimersByTimeAsync(1000);
    unsubscribe();
    await vi.advanceTimersByTimeAsync(1000);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('SimulatedTrainer: setTargetPower', () => {
  it('rejects when not connected', async () => {
    const trainer = new SimulatedTrainer(quiet);
    await expect(trainer.setTargetPower(200)).rejects.toThrow('not connected');
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('rejects %s watts', async (watts) => {
    const { trainer } = await connected();
    await expect(trainer.setTargetPower(watts)).rejects.toThrow(RangeError);
  });

  it('clears the target on disconnect', async () => {
    const { trainer, samples } = await connected({ freeRidePowerW: 150 });
    await trainer.setTargetPower(300);
    await trainer.disconnect();
    const again = trainer.connect();
    await vi.advanceTimersByTimeAsync(100);
    await again;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(samples.at(-1)!.powerW).toBe(150);
  });
});

it('rejects a non-positive interval', () => {
  expect(() => new SimulatedTrainer({ intervalMs: 0 })).toThrow(RangeError);
});
