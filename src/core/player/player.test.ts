import { describe, expect, it } from 'vitest';
import type { Workout } from '../workout/types';
import { WorkoutPlayer, type PlayerState, type TargetChange } from './player';

/** A clock that only moves when told to. */
class FakeClock {
  ms = 1000; // not zero, so nothing relies on the clock starting at 0
  now = () => this.ms;
  advance(sec: number) {
    this.ms += sec * 1000;
  }
}

// 10 s warm-up ramp 50→70 %, 20 s at 100 %, 0 s step, 30 s free ride. Total 60 s.
const workout: Workout = {
  name: 'Test',
  steps: [
    { durationSec: 10, target: { kind: 'powerRamp', from: 0.5, to: 0.7 }, label: 'Warm-up' },
    { durationSec: 20, target: { kind: 'power', ftpFraction: 1 } },
    { durationSec: 0, target: { kind: 'power', ftpFraction: 2 } },
    { durationSec: 30, target: { kind: 'free' } },
  ],
};

function setup(w: Workout = workout) {
  const clock = new FakeClock();
  const player = new WorkoutPlayer(w, { clock });
  const states: PlayerState[] = [];
  const steps: (number | null)[] = [];
  const targets: TargetChange[] = [];
  player.onStateChange((s) => states.push(s));
  player.onStepChange((s) => steps.push(s.stepIndex));
  player.onTargetChange((t) => targets.push(t));
  /** Advance the clock in small ticks, as a UI interval would. */
  const ride = (sec: number, tickSec = 0.25) => {
    for (let t = 0; t < sec - 1e-9; t += tickSec) {
      clock.advance(Math.min(tickSec, sec - t));
      player.tick();
    }
  };
  return { clock, player, states, steps, targets, ride };
}

describe('WorkoutPlayer', () => {
  it('starts idle with nothing current', () => {
    const { player } = setup();
    expect(player.snapshot()).toEqual({
      state: 'idle',
      elapsedSec: 0,
      positionSec: 0,
      totalSec: 60,
      stepIndex: null,
      step: null,
      lapElapsedSec: 0,
      lapRemainingSec: 0,
      target: null,
    });
  });

  it('start enters the first step and announces its target', () => {
    const { player, states, steps, targets } = setup();
    player.start();
    expect(states).toEqual(['running']);
    expect(steps).toEqual([0]);
    expect(targets).toEqual([
      {
        target: { kind: 'power', ftpFraction: 0.5 },
        state: 'running',
        stepIndex: 0,
        reason: 'start',
      },
    ]);
    expect(player.snapshot()).toMatchObject({ stepIndex: 0, lapRemainingSec: 10 });
  });

  it('reports elapsed, lap elapsed and lap remaining from the clock', () => {
    const { player, clock } = setup();
    player.start();
    clock.advance(14);
    expect(player.snapshot()).toMatchObject({
      elapsedSec: 14,
      positionSec: 14,
      stepIndex: 1,
      lapElapsedSec: 4,
      lapRemainingSec: 16,
      target: { kind: 'power', ftpFraction: 1 },
    });
  });

  it('interpolates ramp targets', () => {
    const { player, clock } = setup();
    player.start();
    clock.advance(5);
    expect(player.snapshot().target?.kind).toBe('power');
    const target = player.snapshot().target as { ftpFraction: number };
    expect(target.ftpFraction).toBeCloseTo(0.6);
  });

  it('emits ramp target changes about once per second', () => {
    const { player, targets, ride } = setup();
    player.start();
    ride(9.9);
    const ramp = targets.filter((t) => t.reason === 'ramp');
    expect(ramp).toHaveLength(9); // at 1 s … 9 s
    const fractions = ramp.map((t) => (t.target as { ftpFraction: number }).ftpFraction);
    expect(fractions[0]).toBeCloseTo(0.52);
    expect(fractions[8]).toBeCloseTo(0.68);
  });

  it('honours a custom ramp update interval', () => {
    const clock = new FakeClock();
    const player = new WorkoutPlayer(workout, { clock, rampUpdateIntervalSec: 2.5 });
    const reasons: string[] = [];
    player.onTargetChange((t) => reasons.push(t.reason));
    player.start();
    for (let i = 0; i < 39; i++) {
      clock.advance(0.25);
      player.tick();
    }
    expect(reasons).toEqual(['start', 'ramp', 'ramp', 'ramp']); // 2.5, 5, 7.5 s
  });

  it('announces step transitions on tick, skipping zero-length steps', () => {
    const { player, steps, targets, ride } = setup();
    player.start();
    ride(35);
    expect(steps).toEqual([0, 1, 3]);
    const stepChanges = targets.filter((t) => t.reason === 'step');
    expect(stepChanges.map((t) => t.target)).toEqual([
      { kind: 'power', ftpFraction: 1 },
      { kind: 'free' },
    ]);
  });

  it('does not emit anything on ticks within a steady step', () => {
    const { player, targets, ride, clock } = setup();
    player.start();
    clock.advance(10);
    player.tick();
    const count = targets.length;
    ride(5);
    expect(targets).toHaveLength(count);
  });

  it('announces only the latest step when one tick crosses several', () => {
    const { player, clock, steps } = setup();
    player.start();
    clock.advance(31);
    player.tick();
    expect(steps).toEqual([0, 3]);
  });

  it('finishes at the end of the last step and stops the clock there', () => {
    const { player, clock, states, targets } = setup();
    player.start();
    clock.advance(62.5); // the tick comes late
    player.tick();
    expect(states).toEqual(['running', 'finished']);
    expect(targets.at(-1)).toEqual({
      target: null,
      state: 'finished',
      stepIndex: null,
      reason: 'finish',
    });
    clock.advance(10);
    expect(player.snapshot()).toMatchObject({
      state: 'finished',
      elapsedSec: 60,
      positionSec: 60,
      stepIndex: null,
      target: null,
      lapRemainingSec: 0,
    });
  });

  describe('pause and resume', () => {
    it('freezes the clock while paused', () => {
      const { player, clock } = setup();
      player.start();
      clock.advance(12);
      player.pause();
      clock.advance(100);
      expect(player.snapshot()).toMatchObject({
        state: 'paused',
        elapsedSec: 12,
        positionSec: 12,
        stepIndex: 1,
        lapElapsedSec: 2,
      });
      player.resume();
      clock.advance(3);
      expect(player.snapshot()).toMatchObject({
        state: 'running',
        elapsedSec: 15,
        positionSec: 15,
        lapElapsedSec: 5,
      });
    });

    it('accounts for several pauses', () => {
      const { player, clock } = setup();
      player.start();
      for (let i = 0; i < 3; i++) {
        clock.advance(2);
        player.pause();
        clock.advance(50);
        player.resume();
      }
      expect(player.snapshot().elapsedSec).toBe(6);
    });

    it('emits a null target on pause and the step target on resume', () => {
      const { player, clock, states, targets } = setup();
      player.start();
      clock.advance(12);
      player.pause();
      player.resume();
      expect(states).toEqual(['running', 'paused', 'running']);
      expect(targets.slice(-2)).toEqual([
        { target: null, state: 'paused', stepIndex: 1, reason: 'pause' },
        {
          target: { kind: 'power', ftpFraction: 1 },
          state: 'running',
          stepIndex: 1,
          reason: 'resume',
        },
      ]);
    });

    it('still reports the step target in the snapshot while paused', () => {
      const { player, clock } = setup();
      player.start();
      clock.advance(12);
      player.pause();
      expect(player.snapshot().target).toEqual({ kind: 'power', ftpFraction: 1 });
    });

    it('settles a step edge the clock passed before pausing', () => {
      const { player, clock, steps } = setup();
      player.start();
      clock.advance(11); // no tick since the edge at 10 s
      player.pause();
      expect(steps).toEqual([0, 1]);
    });

    it('finishes instead of pausing when the workout is already over', () => {
      const { player, clock, states } = setup();
      player.start();
      clock.advance(61);
      player.pause();
      expect(states).toEqual(['running', 'finished']);
    });

    it('does nothing on tick while paused', () => {
      const { player, clock, targets } = setup();
      player.start();
      player.pause();
      const count = targets.length;
      clock.advance(100);
      player.tick();
      expect(targets).toHaveLength(count);
    });
  });

  describe('skip', () => {
    it('skipForward jumps to the next step, keeping ridden time', () => {
      const { player, clock, steps, targets } = setup();
      player.start();
      clock.advance(3);
      player.skipForward();
      expect(steps).toEqual([0, 1]);
      expect(targets.at(-1)).toMatchObject({ reason: 'step', stepIndex: 1 });
      expect(player.snapshot()).toMatchObject({
        elapsedSec: 3,
        positionSec: 10,
        lapElapsedSec: 0,
      });
      clock.advance(2);
      expect(player.snapshot()).toMatchObject({ elapsedSec: 5, positionSec: 12 });
    });

    it('skipForward passes over zero-length steps', () => {
      const { player } = setup();
      player.start();
      player.skipForward();
      player.skipForward();
      expect(player.snapshot().stepIndex).toBe(3);
    });

    it('skipForward on the last step finishes', () => {
      const { player, states } = setup();
      player.start();
      player.skipForward();
      player.skipForward();
      player.skipForward();
      expect(states).toEqual(['running', 'finished']);
      expect(player.snapshot().positionSec).toBe(60);
    });

    it('skipBack goes to the start of the previous step, past zero-length steps', () => {
      const { player, clock, steps } = setup();
      player.start();
      clock.advance(40); // step 3
      player.tick();
      player.skipBack();
      expect(player.snapshot()).toMatchObject({
        stepIndex: 1,
        positionSec: 10,
        lapElapsedSec: 0,
        elapsedSec: 40,
      });
      expect(steps).toEqual([0, 3, 1]);
    });

    it('skipBack on the first step restarts it', () => {
      const { player, clock, steps } = setup();
      player.start();
      clock.advance(4);
      player.skipBack();
      expect(player.snapshot()).toMatchObject({ stepIndex: 0, positionSec: 0, elapsedSec: 4 });
      expect(steps).toEqual([0, 0]);
    });

    it('skipping while paused stays paused and emits a null target', () => {
      const { player, clock, targets, states } = setup();
      player.start();
      player.pause();
      player.skipForward();
      expect(states).toEqual(['running', 'paused']);
      expect(targets.at(-1)).toEqual({
        target: null,
        state: 'paused',
        stepIndex: 1,
        reason: 'step',
      });
      clock.advance(10);
      expect(player.snapshot()).toMatchObject({ positionSec: 10, elapsedSec: 0 });
    });

    it('restarts ramp updates from the new position', () => {
      const { player, ride, targets } = setup();
      player.start();
      ride(1.5);
      player.skipBack(); // back to 0 s of the ramp
      const before = targets.length;
      ride(1);
      expect(targets.slice(before).map((t) => t.reason)).toEqual(['ramp']);
    });
  });

  describe('invalid transitions', () => {
    it('rejects controls in the wrong state', () => {
      const { player } = setup();
      expect(() => player.pause()).toThrow('Cannot pause while idle');
      expect(() => player.resume()).toThrow('Cannot resume while idle');
      expect(() => player.skipForward()).toThrow('Cannot skipForward while idle');
      player.start();
      expect(() => player.start()).toThrow('Cannot start while running');
      expect(() => player.resume()).toThrow('Cannot resume while running');
      player.pause();
      expect(() => player.pause()).toThrow('Cannot pause while paused');
    });

    it('rejects controls once finished', () => {
      const { player } = setup({
        name: 'One',
        steps: [{ durationSec: 5, target: { kind: 'free' } }],
      });
      player.start();
      player.skipForward();
      expect(player.state).toBe('finished');
      expect(() => player.skipBack()).toThrow('Cannot skipBack while finished');
      expect(() => player.start()).toThrow('Cannot start while finished');
    });

    it('rejects a non-positive ramp interval', () => {
      expect(() => new WorkoutPlayer(workout, { rampUpdateIntervalSec: 0 })).toThrow(RangeError);
    });
  });

  it('finishes an empty workout immediately on start', () => {
    const { player, states, steps } = setup({ name: 'Empty', steps: [] });
    player.start();
    expect(states).toEqual(['running', 'finished']);
    expect(steps).toEqual([]);
    expect(player.snapshot()).toMatchObject({ elapsedSec: 0, totalSec: 0 });
  });

  it('carries HR targets through unchanged', () => {
    const { player } = setup({
      name: 'HR',
      steps: [{ durationSec: 60, target: { kind: 'heartRate', bpm: 140 } }],
    });
    player.start();
    expect(player.snapshot().target).toEqual({ kind: 'heartRate', bpm: 140 });
  });

  it('uses performance.now() by default', () => {
    const player = new WorkoutPlayer(workout);
    player.start();
    expect(player.snapshot().elapsedSec).toBeGreaterThanOrEqual(0);
    expect(player.snapshot().elapsedSec).toBeLessThan(1);
  });
});
