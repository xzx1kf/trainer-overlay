import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { looksLikeFit, rideFileName, RideFiles } from '../src/main/ride-files';

const FIT = (() => {
  const b = new Uint8Array(16);
  b[0] = 14;
  b.set([0x2e, 0x46, 0x49, 0x54], 8);
  return b;
})();
// Local time, so the expected names don't depend on the machine's time zone.
const START = new Date(2026, 11, 3, 18, 30, 15).getTime();

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rides-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function files(chosen?: string, openResult = '') {
  const show = vi.fn();
  const open = vi.fn((_path: string) => Promise.resolve(openResult));
  const rides = new RideFiles({
    dir: join(dir, 'rides'),
    chooseExportPath: () => Promise.resolve(chosen),
    showItemInFolder: show,
    openPath: open,
  });
  return { rides, show, open };
}

describe('rideFileName', () => {
  it('names the file after the local start time and the workout', () => {
    expect(rideFileName({ workoutName: 'Norwegian Sub-T 6x5m', startMs: START })).toBe(
      '2026-12-03 1830 Norwegian Sub-T 6x5m.fit',
    );
  });

  it('makes the workout name safe for Windows', () => {
    expect(rideFileName({ workoutName: 'a/b\\c:d*e?f"g<h>i|j\u0001  ..', startMs: START })).toBe(
      '2026-12-03 1830 a b c d e f g h i j.fit',
    );
    expect(rideFileName({ workoutName: '   ', startMs: START })).toBe('2026-12-03 1830.fit');
    expect(rideFileName({ workoutName: 'x'.repeat(200), startMs: START })).toHaveLength(
      '2026-12-03 1830 '.length + 80 + '.fit'.length,
    );
  });
});

describe('looksLikeFit', () => {
  it('checks the header size and ".FIT" signature', () => {
    expect(looksLikeFit(FIT)).toBe(true);
    expect(looksLikeFit(new Uint8Array(16))).toBe(false);
    expect(looksLikeFit(FIT.subarray(0, 10))).toBe(false);
  });
});

describe('RideFiles', () => {
  it('saves into the rides folder, creating it, without overwriting', async () => {
    const { rides } = files();
    const info = { workoutName: 'Test', startMs: START };
    const first = await rides.save(FIT, info);
    const second = await rides.save(FIT, info);
    expect(first.fileName).toBe('2026-12-03 1830 Test.fit');
    expect(second.fileName).toBe('2026-12-03 1830 Test (2).fit');
    expect((await readdir(join(dir, 'rides'))).sort()).toEqual(
      [first.fileName, second.fileName].sort(),
    );
    expect(new Uint8Array(await readFile(first.path))).toEqual(FIT);
  });

  it.each([
    ['not bytes', 'hello', { workoutName: 'T', startMs: START }, 'Ride data must be bytes'],
    ['not FIT', new Uint8Array(16), { workoutName: 'T', startMs: START }, 'not a FIT file'],
    ['no name', FIT, { startMs: START }, 'needs a workout name'],
    ['no start', FIT, { workoutName: 'T', startMs: 'now' }, 'needs a start time'],
    [
      'a bad planned workout id',
      FIT,
      { workoutName: 'T', startMs: START, pairedEventId: 'abc' },
      'invalid planned workout id',
    ],
  ])('rejects %s', async (_, bytes, info, message) => {
    await expect(files().rides.save(bytes, info)).rejects.toThrow(message);
  });

  it('passes on the planned workout a ride was for', async () => {
    const { rides } = files();
    const saved = await rides.save(FIT, { workoutName: 'T', startMs: START, pairedEventId: 42 });
    expect(saved.pairedEventId).toBe(42);
    const plain = await rides.save(FIT, { workoutName: 'T', startMs: START });
    expect(plain).not.toHaveProperty('pairedEventId');
  });

  it('exports a copy of a ride it saved to the chosen place', async () => {
    const target = join(dir, 'copy.fit');
    const { rides } = files(target);
    const saved = await rides.save(FIT, { workoutName: 'T', startMs: START });
    expect(await rides.exportFile(saved.path)).toBe(target);
    expect(new Uint8Array(await readFile(target))).toEqual(FIT);
  });

  it('returns null when the export dialog is cancelled', async () => {
    const { rides } = files(undefined);
    const saved = await rides.save(FIT, { workoutName: 'T', startMs: START });
    expect(await rides.exportFile(saved.path)).toBeNull();
  });

  it('only exports or shows files it saved', async () => {
    const { rides, show } = files(join(dir, 'x.fit'));
    const saved = await rides.save(FIT, { workoutName: 'T', startMs: START });
    rides.showInFolder(saved.path);
    expect(show).toHaveBeenCalledWith(saved.path);
    await expect(rides.exportFile('C:\\Windows\\win.ini')).rejects.toThrow('Unknown ride file');
    expect(() => rides.showInFolder(join(dir, 'other.fit'))).toThrow('Unknown ride file');
  });
});

describe('RideFiles.openFolder', () => {
  it('creates the rides folder and opens it, even before the first ride', async () => {
    const { rides, open } = files();
    await rides.openFolder();
    expect(open).toHaveBeenCalledWith(join(dir, 'rides'));
    expect(await readdir(join(dir, 'rides'))).toEqual([]);
  });

  it('reports a folder that could not be opened', async () => {
    const { rides } = files(undefined, 'Access is denied.');
    await expect(rides.openFolder()).rejects.toThrow(
      'Could not open the rides folder: Access is denied.',
    );
  });
});
