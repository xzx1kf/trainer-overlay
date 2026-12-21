import { describe, expect, it } from 'vitest';
import { KeepAwake, keepsAwake, type PowerBlocker } from '../src/main/keep-awake';

/** A fake of Electron's powerSaveBlocker that records what was asked of it. */
function fakeBlocker() {
  const started = new Map<number, string>();
  let next = 0;
  const calls: string[] = [];
  const blocker: PowerBlocker = {
    start(type) {
      const id = next++;
      started.set(id, type);
      calls.push(`start ${type}`);
      return id;
    },
    stop(id) {
      started.delete(id);
      calls.push(`stop ${id}`);
    },
    isStarted: (id) => started.has(id),
  };
  return { blocker, started, calls };
}

describe('keepsAwake', () => {
  it('keeps the PC awake while a ride is running or paused', () => {
    expect(keepsAwake('running')).toBe(true);
    expect(keepsAwake('paused')).toBe(true);
    expect(keepsAwake('finished')).toBe(false);
    expect(keepsAwake('none')).toBe(false);
  });
});

describe('KeepAwake', () => {
  it('keeps the display on from ride start and releases it when the ride finishes', () => {
    const { blocker, started, calls } = fakeBlocker();
    const keepAwake = new KeepAwake(blocker);
    expect(keepAwake.active).toBe(false);

    keepAwake.setRideStatus('running');
    expect(keepAwake.active).toBe(true);
    expect([...started.values()]).toEqual(['prevent-display-sleep']);

    keepAwake.setRideStatus('finished');
    expect(keepAwake.active).toBe(false);
    expect(started.size).toBe(0);
    expect(calls).toEqual(['start prevent-display-sleep', 'stop 0']);
  });

  it('holds one block through pause and resume', () => {
    const { blocker, calls } = fakeBlocker();
    const keepAwake = new KeepAwake(blocker);
    keepAwake.setRideStatus('running');
    keepAwake.setRideStatus('paused');
    keepAwake.setRideStatus('running');
    keepAwake.setRideStatus('running');
    expect(keepAwake.active).toBe(true);
    expect(calls).toEqual(['start prevent-display-sleep']);
  });

  it('releases when a ride is closed without finishing', () => {
    const { blocker, started } = fakeBlocker();
    const keepAwake = new KeepAwake(blocker);
    keepAwake.setRideStatus('paused');
    keepAwake.setRideStatus('none');
    expect(started.size).toBe(0);
  });

  it('does nothing when no ride is active', () => {
    const { blocker, calls } = fakeBlocker();
    const keepAwake = new KeepAwake(blocker);
    keepAwake.setRideStatus('none');
    keepAwake.setRideStatus('finished');
    keepAwake.release();
    expect(calls).toEqual([]);
  });

  it('can be released more than once (window closed, then app quit)', () => {
    const { blocker, calls } = fakeBlocker();
    const keepAwake = new KeepAwake(blocker);
    keepAwake.setRideStatus('running');
    keepAwake.release();
    keepAwake.release();
    expect(calls).toEqual(['start prevent-display-sleep', 'stop 0']);
  });

  it('starts a new block for the next ride', () => {
    const { blocker, calls } = fakeBlocker();
    const keepAwake = new KeepAwake(blocker);
    keepAwake.setRideStatus('running');
    keepAwake.setRideStatus('finished');
    keepAwake.setRideStatus('running');
    expect(keepAwake.active).toBe(true);
    expect(calls).toEqual(['start prevent-display-sleep', 'stop 0', 'start prevent-display-sleep']);
  });

  it('takes the block again if it was stopped from elsewhere', () => {
    const { blocker, started, calls } = fakeBlocker();
    const keepAwake = new KeepAwake(blocker);
    keepAwake.setRideStatus('running');
    started.clear();
    keepAwake.setRideStatus('paused');
    expect(keepAwake.active).toBe(true);
    expect(calls).toEqual(['start prevent-display-sleep', 'start prevent-display-sleep']);
  });
});
