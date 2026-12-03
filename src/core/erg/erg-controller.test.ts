import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkoutPlayer } from '../player/player';
import { SimulatedTrainer } from '../trainer/simulated-trainer';
import type { Workout } from '../workout/types';
import { ErgController, type ErgControllerOptions, type ErgMode } from './erg-controller';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

// 10 s ramp 50→60 %, 10 s at 100 %, 10 s HR, 10 s free. Total 40 s.
const workout: Workout = {
  name: 'Test',
  steps: [
    { durationSec: 10, target: { kind: 'powerRamp', from: 0.5, to: 0.6 } },
    { durationSec: 10, target: { kind: 'power', ftpFraction: 1 } },
    { durationSec: 10, target: { kind: 'heartRate', bpm: 130 } },
    { durationSec: 10, target: { kind: 'free' } },
  ],
};

async function setup(
  options: Partial<Omit<ErgControllerOptions, 'player' | 'trainer'>> & { connect?: boolean } = {},
) {
  const { connect = true, ...rest } = options;
  const player = new WorkoutPlayer(workout, { clock: { now: () => Date.now() } });
  const trainer = new SimulatedTrainer({ connectDelayMs: 0, random: () => 0.5 });
  if (connect) {
    const connecting = trainer.connect();
    await vi.advanceTimersByTimeAsync(0);
    await connecting;
  }
  const sent: (number | null)[] = [];
  const real = trainer.setTargetPower.bind(trainer);
  vi.spyOn(trainer, 'setTargetPower').mockImplementation((watts) => {
    sent.push(watts);
    return real(watts);
  });
  const erg = new ErgController({ player, trainer, ftp: 200, ...rest });
  const modes: ErgMode[] = [];
  const errors: Error[] = [];
  erg.onModeChange((m) => modes.push(m));
  erg.onError((e) => errors.push(e));

  /** Advance time in 250 ms ticks, as the UI would. */
  const ride = async (sec: number) => {
    for (let i = 0; i < sec * 4; i++) {
      await vi.advanceTimersByTimeAsync(250);
      player.tick();
    }
    await vi.advanceTimersByTimeAsync(0);
  };
  return { player, trainer, erg, sent, modes, errors, ride };
}

describe('ErgController', () => {
  it('is idle and sends nothing before the workout starts', async () => {
    const { erg, sent } = await setup();
    expect(erg.mode).toEqual({ kind: 'idle' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toEqual([]);
  });

  it('sends round(ftp × fraction) on start and on step change', async () => {
    const { player, sent, erg, ride } = await setup();
    player.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([100]);
    await ride(10.5);
    expect(sent.at(-1)).toBe(200);
    expect(erg.mode).toEqual({ kind: 'erg', watts: 200 });
  });

  it('follows a ramp at most once a second, only when the watts change', async () => {
    const { player, sent, ride } = await setup();
    player.start();
    await ride(9.5);
    // 50→60 % of 200 W: 100, 102, 104 … 118 W, one per second.
    expect(sent).toEqual([100, 102, 104, 106, 108, 110, 112, 114, 116, 118]);
  });

  it('skips ramp updates whose rounded watts do not change', async () => {
    const { player, trainer, ride } = await setup({ ftp: 10 }); // 5 → 6 W over 10 s
    player.start();
    await ride(9.5);
    const calls = vi.mocked(trainer.setTargetPower).mock.calls.map(([w]) => w);
    expect(calls).toEqual([5, 6]);
    expect(new Set(calls).size).toBe(calls.length);
  });

  it('does not resend the same watts when steady', async () => {
    const { player, sent, ride } = await setup();
    player.start();
    await ride(15);
    const count = sent.length;
    await ride(4);
    expect(sent).toHaveLength(count);
  });

  it('releases ERG on HR and free-ride steps and says why', async () => {
    const { player, sent, modes, ride } = await setup();
    player.start();
    await ride(20.5);
    expect(sent.at(-1)).toBeNull();
    expect(modes.at(-1)).toEqual({ kind: 'released', reason: 'heartRate' });
    const count = sent.length;
    await ride(10);
    expect(modes.at(-1)).toEqual({ kind: 'released', reason: 'free' });
    expect(sent).toHaveLength(count); // already released: nothing new to send
  });

  it('releases ERG when the workout finishes', async () => {
    const { player, sent, erg } = await setup();
    player.start();
    await vi.advanceTimersByTimeAsync(0);
    player.skipForward();
    player.skipForward();
    player.skipForward();
    player.skipForward();
    await vi.advanceTimersByTimeAsync(0);
    expect(erg.mode).toEqual({ kind: 'released', reason: 'finished' });
    expect(sent.at(-1)).toBeNull();
  });

  describe('pause', () => {
    it('drops to 50 % FTP by default and restores the target on resume', async () => {
      const { player, sent, erg, ride } = await setup();
      player.start();
      await ride(12); // 100 % step: 200 W
      player.pause();
      await vi.advanceTimersByTimeAsync(0);
      expect(erg.mode).toEqual({ kind: 'paused', watts: 100 });
      expect(sent.at(-1)).toBe(100);
      player.resume();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.at(-1)).toBe(200);
      expect(erg.mode).toEqual({ kind: 'erg', watts: 200 });
    });

    it('uses a configured pause fraction', async () => {
      const { player, sent, ride } = await setup({ pauseFtpFraction: 0.3 });
      player.start();
      await ride(12);
      player.pause();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.at(-1)).toBe(60);
    });

    it('can leave the trainer as it was', async () => {
      const { player, sent, erg, ride } = await setup({ pauseFtpFraction: null });
      player.start();
      await ride(12);
      const count = sent.length;
      player.pause();
      await vi.advanceTimersByTimeAsync(0);
      expect(erg.mode).toEqual({ kind: 'paused', watts: null });
      expect(sent).toHaveLength(count);
      player.resume();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toHaveLength(count); // still 200 W
    });

    it('rejects an invalid pause fraction', async () => {
      await expect(setup({ pauseFtpFraction: -1 })).rejects.toThrow(RangeError);
    });
  });

  describe('FTP changes', () => {
    it('resends the current target at the new FTP', async () => {
      const { player, sent, erg, ride } = await setup();
      player.start();
      await ride(12);
      erg.setFtp(250);
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.at(-1)).toBe(250);
      expect(erg.mode).toEqual({ kind: 'erg', watts: 250 });
    });

    it('rejects an invalid FTP', async () => {
      const { erg } = await setup();
      expect(() => erg.setFtp(0)).toThrow(RangeError);
      await expect(setup({ ftp: Number.NaN })).rejects.toThrow(RangeError);
    });
  });

  describe('connection', () => {
    it('sends the current target once the trainer connects', async () => {
      const { player, trainer, sent, ride } = await setup({ connect: false });
      player.start();
      await ride(12);
      expect(sent).toEqual([]);
      const connecting = trainer.connect();
      await vi.advanceTimersByTimeAsync(0);
      await connecting;
      expect(sent).toEqual([200]);
    });

    it('resends after a reconnect', async () => {
      const { player, trainer, sent, ride } = await setup();
      player.start();
      await ride(12);
      await trainer.disconnect();
      const connecting = trainer.connect();
      await vi.advanceTimersByTimeAsync(0);
      await connecting;
      expect(sent.slice(-2)).toEqual([200, 200]);
    });

    it('reports a rejected command and retries on the next change', async () => {
      const { player, trainer, sent, errors, ride } = await setup();
      vi.mocked(trainer.setTargetPower).mockRejectedValueOnce(new Error('GATT busy'));
      player.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(errors.map((e) => e.message)).toEqual(['GATT busy']);
      await ride(1.1);
      expect(sent).toEqual([102]);
    });
  });

  it('sends only the newest target when several change during one command', async () => {
    const { player, trainer, sent } = await setup();
    let release!: () => void;
    vi.mocked(trainer.setTargetPower).mockImplementationOnce((w) => {
      sent.push(w);
      return new Promise<void>((resolve) => (release = resolve));
    });
    player.start(); // 100 W, held in flight
    player.skipForward(); // 200 W
    player.skipForward(); // HR: release
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([100, null]);
  });

  it('picks up a player that is already running', async () => {
    const player = new WorkoutPlayer(workout, { clock: { now: () => Date.now() } });
    const trainer = new SimulatedTrainer({ connectDelayMs: 0 });
    const connecting = trainer.connect();
    await vi.advanceTimersByTimeAsync(0);
    await connecting;
    const spy = vi.spyOn(trainer, 'setTargetPower');
    player.start();
    player.skipForward();
    const erg = new ErgController({ player, trainer, ftp: 200 });
    await vi.advanceTimersByTimeAsync(0);
    expect(erg.mode).toEqual({ kind: 'erg', watts: 200 });
    expect(spy).toHaveBeenCalledWith(200);
  });

  it('stops following the player after dispose', async () => {
    const { player, erg, sent } = await setup();
    erg.dispose();
    player.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([]);
  });
});
