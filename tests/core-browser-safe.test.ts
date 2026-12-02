import { afterEach, expect, it, vi } from 'vitest';

// src/core also runs in the sandboxed renderer, which has no Node globals.
// Load it, and every dependency it pulls in, with Buffer removed so a
// Node-only dependency fails here instead of as a white window (#23).
const savedBuffer = globalThis.Buffer;

afterEach(() => {
  globalThis.Buffer = savedBuffer;
});

it('loads and parses a .zwo without Node’s Buffer', async () => {
  vi.resetModules();
  // @ts-expect-error -- simulating the browser, where Buffer doesn't exist
  delete globalThis.Buffer;
  expect(typeof Buffer).toBe('undefined');

  const core = await import('../src/core');
  const { workout } = core.parseZwo(
    '<workout_file><name>x</name><workout><SteadyState Duration="60" Power="0.5"/></workout></workout_file>',
  );
  expect(core.totalDuration(workout)).toBe(60);
  expect(() => core.parseZwo('<workout_file>')).toThrow(core.ZwoParseError);
});
