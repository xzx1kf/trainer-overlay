import { describe, expect, it } from 'vitest';
import { runShutdown, type ShutdownHandler } from './shutdown';

/** A handler that logs when it starts and ends, finishing after `ms`. */
function handler(log: string[], name: string, phase: ShutdownHandler['phase'], ms: number) {
  return {
    phase,
    run: async () => {
      log.push(`${name} start`);
      await new Promise((r) => setTimeout(r, ms));
      log.push(`${name} end`);
    },
  };
}

describe('runShutdown', () => {
  it('finishes the release phase before any disconnect starts', async () => {
    const log: string[] = [];
    await runShutdown([
      handler(log, 'strap', 'disconnect', 0),
      handler(log, 'trainer', 'release', 20),
      handler(log, 'save', 'release', 5),
    ]);
    expect(log.indexOf('strap start')).toBeGreaterThan(log.indexOf('trainer end'));
    expect(log.indexOf('strap start')).toBeGreaterThan(log.indexOf('save end'));
  });

  it('runs handlers within a phase in parallel', async () => {
    const log: string[] = [];
    await runShutdown([handler(log, 'a', 'release', 10), handler(log, 'b', 'release', 10)]);
    expect(log.slice(0, 2).sort()).toEqual(['a start', 'b start']);
  });

  it('carries on past a handler that throws or rejects', async () => {
    const log: string[] = [];
    await runShutdown([
      {
        phase: 'release',
        run: () => {
          throw new Error('sync');
        },
      },
      { phase: 'release', run: () => Promise.reject(new Error('async')) },
      handler(log, 'strap', 'disconnect', 0),
    ]);
    expect(log).toEqual(['strap start', 'strap end']);
  });

  it('does nothing without handlers', async () => {
    await expect(runShutdown([])).resolves.toBeUndefined();
  });
});
