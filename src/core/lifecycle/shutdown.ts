/**
 * Running the app's before-close work in order (#43).
 *
 * Taking the trainer out of ERG is the one thing that must happen when the
 * app closes mid-ride. It is a Bluetooth write, and on Windows a GATT
 * operation can fail ("GATT operation failed for unknown reason") when
 * another one is in flight, such as the heart-rate strap disconnecting at the
 * same moment. So shutdown runs in phases, and other sensors only disconnect
 * once the trainer has been released and the ride saved.
 */

export const SHUTDOWN_PHASES = ['release', 'disconnect'] as const;
/**
 * - `release`: take the trainer out of ERG and disconnect it; save the ride.
 * - `disconnect`: disconnect everything else (heart-rate strap).
 */
export type ShutdownPhase = (typeof SHUTDOWN_PHASES)[number];

export interface ShutdownHandler {
  phase: ShutdownPhase;
  run: () => Promise<void> | void;
}

/**
 * Run each phase's handlers in parallel, one phase after another. A handler
 * that throws or rejects doesn't stop the others or the next phase.
 */
export async function runShutdown(handlers: Iterable<ShutdownHandler>): Promise<void> {
  const all = [...handlers];
  for (const phase of SHUTDOWN_PHASES) {
    await Promise.allSettled(all.filter((h) => h.phase === phase).map(async (h) => h.run()));
  }
}
