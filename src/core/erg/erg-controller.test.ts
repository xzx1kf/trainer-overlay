import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkoutPlayer } from '../player/player';
import { SimulatedTrainer } from '../trainer/simulated-trainer';
import type { Workout } from '../workout/types';
import { ErgController, type ErgControllerOptions, type ErgMode } from './erg-controller';
import { SimulatedHeart } from './simulated-heart';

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
  const erg = new ErgController({ player, trainer, ftp: 200, now: () => Date.now(), ...rest });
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

  it('releases ERG on a free-ride step and says why', async () => {
    const { player, sent, modes, ride } = await setup();
    player.start();
    await ride(30.5);
    expect(sent.at(-1)).toBeNull();
    expect(modes.at(-1)).toEqual({ kind: 'released', reason: 'free' });
    const count = sent.length;
    await ride(5);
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

  describe('intensity (#70)', () => {
    it('starts at 100 %', async () => {
      const { erg } = await setup();
      expect(erg.intensity).toBe(1);
    });

    it('scales the current power target straight away, mid-step', async () => {
      const { player, sent, erg, ride } = await setup();
      player.start();
      await ride(12); // 100 % step: 200 W
      expect(erg.adjustIntensity(-1)).toBe(0.99);
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.at(-1)).toBe(198);
      expect(erg.mode).toEqual({ kind: 'erg', watts: 198 });
      erg.adjustIntensity(+3);
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.at(-1)).toBe(204);
    });

    it('scales ramps and carries over to later steps', async () => {
      const { player, sent, erg, ride } = await setup();
      player.start();
      erg.setIntensity(0.9);
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.at(-1)).toBe(90); // 50 % × 0.9 × 200
      await ride(12);
      expect(sent.at(-1)).toBe(180); // next step, 100 % × 0.9
    });

    it('does not drift over many ±1 % steps', async () => {
      const { erg } = await setup();
      for (let i = 0; i < 7; i++) erg.adjustIntensity(+1);
      expect(erg.intensity).toBe(1.07);
      for (let i = 0; i < 7; i++) erg.adjustIntensity(-1);
      expect(erg.intensity).toBe(1);
    });

    it('is clamped to 50–150 %', async () => {
      const { erg } = await setup();
      expect(erg.setIntensity(2)).toBe(1.5);
      expect(erg.adjustIntensity(+1)).toBe(1.5);
      expect(erg.setIntensity(0.1)).toBe(0.5);
      expect(erg.adjustIntensity(-1)).toBe(0.5);
      expect(() => erg.setIntensity(Number.NaN)).toThrow(RangeError);
    });

    it('sends nothing when the clamped intensity does not change', async () => {
      const { player, sent, erg, ride } = await setup();
      player.start();
      await ride(12);
      erg.setIntensity(1.5);
      await vi.advanceTimersByTimeAsync(0);
      const count = sent.length;
      erg.adjustIntensity(+1);
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.length).toBe(count);
    });

    it('leaves the pause power and free ride alone', async () => {
      const { player, sent, erg, ride } = await setup();
      player.start();
      await ride(12);
      erg.setIntensity(1.2);
      player.pause();
      await vi.advanceTimersByTimeAsync(0);
      expect(erg.mode).toEqual({ kind: 'paused', watts: 100 });
      player.resume();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.at(-1)).toBe(240);
      await ride(20); // into the free-ride step
      expect(erg.mode).toEqual({ kind: 'released', reason: 'free' });
    });

    it('keeps the intensity through an FTP change', async () => {
      const { player, sent, erg, ride } = await setup();
      player.start();
      await ride(12);
      erg.setIntensity(0.95);
      erg.setFtp(300);
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.at(-1)).toBe(285);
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
    player.skipForward(); // HR: starts from 200 W, capped at 85 % = 170 W
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([100, 170]);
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

describe('heart-rate ERG', () => {
  /** Ride `sec` in 250 ms ticks, feeding a heart rate each tick. */
  const rideWithHr = async (
    ctx: Awaited<ReturnType<typeof setup>>,
    sec: number,
    bpm: (() => number | null) | number | null,
  ) => {
    for (let i = 0; i < sec * 4; i++) {
      await vi.advanceTimersByTimeAsync(250);
      ctx.player.tick();
      ctx.erg.updateHeartRate(typeof bpm === 'function' ? bpm() : bpm);
    }
    await vi.advanceTimersByTimeAsync(0);
  };

  /** Start the workout and skip to its heart-rate step (♥130, after 200 W). */
  const toHrStep = async (options: Parameters<typeof setup>[0] = {}) => {
    const ctx = await setup(options);
    ctx.player.start();
    await ctx.ride(10.5);
    ctx.player.skipForward();
    await vi.advanceTimersByTimeAsync(0);
    return ctx;
  };

  it('starts from the power just ridden, within the range, and shows the target', async () => {
    const ctx = await toHrStep();
    // Came from 200 W (100 %): clamped to 85 % of 200 W.
    expect(ctx.erg.mode).toEqual({
      kind: 'heartRate',
      targetBpm: 130,
      watts: 170,
      status: 'noHeartRate',
    });
    expect(ctx.sent.at(-1)).toBe(170);
  });

  it('raises power gradually while heart rate is below the target', async () => {
    const ctx = await toHrStep({
      heartRate: { lthr: 160, minFtpFraction: 0.4, maxFtpFraction: 1 },
    });
    expect(ctx.sent.at(-1)).toBe(200);
    // Mid-workout swap to an easier start to see the rise.
    ctx.erg.setHeartRateSettings({ lthr: 160, minFtpFraction: 0.4, maxFtpFraction: 0.6 });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.sent.at(-1)).toBe(120);
    ctx.erg.setHeartRateSettings({ lthr: 160, minFtpFraction: 0.4, maxFtpFraction: 1 });
    await rideWithHr(ctx, 8, 100);
    const watts = ctx.sent.at(-1)!;
    // 30 bpm low: rises at the 0.5 W/s limit, about 4 W in 8 s.
    expect(watts).toBeGreaterThanOrEqual(123);
    expect(watts).toBeLessThanOrEqual(125);
    expect(ctx.erg.mode).toMatchObject({ kind: 'heartRate', status: 'tracking' });
  });

  it('sends at most one command a second', async () => {
    const ctx = await toHrStep();
    const before = ctx.sent.length;
    await rideWithHr(ctx, 4, 150); // too high: drops 3 W/s
    expect(ctx.sent.length - before).toBeLessThanOrEqual(4);
    expect(ctx.erg.mode).toMatchObject({ kind: 'heartRate', status: 'tooHigh' });
    expect(ctx.sent.at(-1)).toBeLessThan(170);
  });

  it('holds the power and says so without heart rate', async () => {
    const ctx = await toHrStep();
    await rideWithHr(ctx, 3, 110);
    const held = ctx.sent.at(-1);
    const count = ctx.sent.length;
    await rideWithHr(ctx, 4, null);
    expect(ctx.erg.mode).toMatchObject({ kind: 'heartRate', status: 'noHeartRate', watts: held });
    expect(ctx.sent).toHaveLength(count);
  });

  it('treats a heart rate that stopped arriving as none', async () => {
    const ctx = await toHrStep();
    await rideWithHr(ctx, 2, 120);
    expect(ctx.erg.mode).toMatchObject({ status: 'tracking' });
    await ctx.ride(6); // no readings for 6 s
    ctx.erg.setFtp(200); // anything that re-evaluates
    expect(ctx.erg.mode).toMatchObject({ status: 'noHeartRate' });
  });

  it('resolves % LTHR targets from the LTHR setting', async () => {
    const lthrWorkout: Workout = {
      name: 'LTHR',
      steps: [{ durationSec: 60, target: { kind: 'heartRate', lthrFraction: 0.8 } }],
    };
    const player = new WorkoutPlayer(lthrWorkout, { clock: { now: () => Date.now() } });
    const trainer = new SimulatedTrainer({ connectDelayMs: 0 });
    const connecting = trainer.connect();
    await vi.advanceTimersByTimeAsync(0);
    await connecting;
    const erg = new ErgController({
      player,
      trainer,
      ftp: 200,
      now: () => Date.now(),
      heartRate: { lthr: 165, minFtpFraction: 0.4, maxFtpFraction: 0.85 },
    });
    player.start();
    // No power ridden before: starts at the bottom of the range.
    expect(erg.mode).toMatchObject({ kind: 'heartRate', targetBpm: 132, watts: 80 });
    erg.setHeartRateSettings({ lthr: 170, minFtpFraction: 0.4, maxFtpFraction: 0.85 });
    expect(erg.mode).toMatchObject({ targetBpm: 136 });
    erg.dispose();
    await trainer.disconnect();
  });

  it('pauses at the pause power and carries on from the held power on resume', async () => {
    const ctx = await toHrStep();
    await rideWithHr(ctx, 3, 150);
    const before = ctx.erg.mode;
    expect(before.kind).toBe('heartRate');
    ctx.player.pause();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.sent.at(-1)).toBe(100);
    await rideWithHr(ctx, 60, 150); // a minute paused moves nothing
    ctx.player.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.erg.mode).toMatchObject({
      kind: 'heartRate',
      watts: (before as { watts: number }).watts,
    });
  });

  it('leaves heart-rate ERG at the next step', async () => {
    const ctx = await toHrStep();
    await rideWithHr(ctx, 10.5, 125);
    expect(ctx.erg.mode).toEqual({ kind: 'released', reason: 'free' });
    expect(ctx.sent.at(-1)).toBeNull();
  });

  it('follows an FTP change with the power range', async () => {
    const ctx = await toHrStep();
    ctx.erg.setFtp(100);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.erg.mode).toMatchObject({ kind: 'heartRate', watts: 85 });
  });

  it('rejects bad heart-rate settings', async () => {
    await expect(
      setup({ heartRate: { lthr: 0, minFtpFraction: 0.4, maxFtpFraction: 0.85 } }),
    ).rejects.toThrow(RangeError);
    await expect(
      setup({ heartRate: { lthr: 160, minFtpFraction: 0.9, maxFtpFraction: 0.85 } }),
    ).rejects.toThrow(RangeError);
  });
});

describe('heart-rate ERG warm start', () => {
  /** `count` × (3 min at ♥140, 60 s at 50 %), like a rep workout. */
  const reps = (count: number, secondTarget = 140): Workout => ({
    name: 'Reps',
    steps: Array.from({ length: count }, (_, i) => [
      {
        durationSec: 180,
        target: { kind: 'heartRate' as const, bpm: i === 1 ? secondTarget : 140 },
      },
      { durationSec: 60, target: { kind: 'power' as const, ftpFraction: 0.5 } },
    ]).flat(),
  });

  /**
   * Ride a workout at FTP 286 W and HR ERG range 85–100 %, with a simulated
   * heart answering whatever the trainer was last told (steady 140 bpm ≈ 280 W).
   * Returns heart rate and target watts once a second.
   */
  async function rideReps(workout: Workout, seconds: number) {
    const player = new WorkoutPlayer(workout, { clock: { now: () => Date.now() } });
    const trainer = new SimulatedTrainer({ connectDelayMs: 0 });
    const connecting = trainer.connect();
    await vi.advanceTimersByTimeAsync(0);
    await connecting;
    const erg = new ErgController({
      player,
      trainer,
      ftp: 286,
      now: () => Date.now(),
      heartRate: { lthr: 146, minFtpFraction: 0.85, maxFtpFraction: 1 },
    });
    const heart = new SimulatedHeart({ restingBpm: 60, bpmPerWatt: 0.285, initialBpm: 120 });
    const log: { bpm: number; watts: number; step: number | null }[] = [];
    player.start();
    for (let t = 0; t < seconds; t++) {
      for (let q = 0; q < 4; q++) {
        await vi.advanceTimersByTimeAsync(250);
        player.tick();
        erg.updateHeartRate(Math.round(heart.heartRateBpm));
      }
      const mode = erg.mode;
      const watts = mode.kind === 'erg' || mode.kind === 'heartRate' ? mode.watts : 0;
      heart.step(watts, 1);
      log.push({ bpm: Math.round(heart.heartRateBpm), watts, step: player.snapshot().stepIndex });
    }
    erg.dispose();
    await trainer.disconnect();
    return log;
  }

  it('starts a repeat at the power the last rep ended at', async () => {
    const log = await rideReps(reps(2), 240 + 5);
    const rep1End = log[178]!.watts;
    expect(rep1End).toBeGreaterThan(250);
    // First second of rep 2 (step 2), after the 143 W recovery.
    const rep2Start = log.find((s) => s.step === 2)!.watts;
    expect(rep2Start).toBe(rep1End);
  });

  it('does not warm start a heart-rate step with a different target', async () => {
    const log = await rideReps(reps(2, 120), 240 + 5);
    // Starts from the 143 W recovery, clamped to the 85 % floor.
    expect(log.find((s) => s.step === 2)!.watts).toBe(243);
  });

  it('reaches the target sooner in later reps, without overshooting', async () => {
    const log = await rideReps(reps(6), 6 * 240);
    for (let rep = 1; rep < 6; rep++) {
      const inRep = log.filter((s) => s.step === rep * 2);
      expect(Math.max(...inRep.map((s) => s.bpm))).toBeLessThanOrEqual(143);
      // Without the warm start each rep climbs from the 243 W floor again and
      // spends ~52 s of 3 min at 140 ± 2 bpm; with it, ~89 s.
      const onTarget = inRep.filter((s) => Math.abs(s.bpm - 140) <= 2).length;
      expect(onTarget).toBeGreaterThanOrEqual(80);
      expect(inRep.findIndex((s) => s.bpm >= 138)).toBeLessThanOrEqual(100);
    }
  });
});
