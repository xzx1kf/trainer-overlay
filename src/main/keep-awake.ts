import type { RideStatus } from '../preload/api';

/**
 * Keeps the screen on and the PC awake during a ride (#51). Riding gives
 * Windows no keyboard or mouse input, so without this the display turns off
 * at its idle timeout, and the PC can sleep and drop the Bluetooth link to the
 * trainer. See docs/power/keep-awake.md.
 *
 * No Electron here: Electron's `powerSaveBlocker` is passed in, so this is
 * unit tested with a fake.
 */

/** The part of Electron's `powerSaveBlocker` this uses. */
export interface PowerBlocker {
  start(type: 'prevent-app-suspension' | 'prevent-display-sleep'): number;
  stop(id: number): void;
  isStarted(id: number): boolean;
}

/**
 * Whether the ride's state needs the PC kept awake. A paused ride does too:
 * the rider is still on the bike and the trainer is still connected.
 */
export function keepsAwake(status: RideStatus): boolean {
  return status === 'running' || status === 'paused';
}

export class KeepAwake {
  private id: number | null = null;

  constructor(private readonly blocker: PowerBlocker) {}

  /** A block is held right now. */
  get active(): boolean {
    return this.id !== null && this.blocker.isStarted(this.id);
  }

  /** Follow the ride: hold the block while it runs or is paused, release it otherwise. */
  setRideStatus(status: RideStatus): void {
    if (keepsAwake(status)) this.hold();
    else this.release();
  }

  /** Let the PC sleep normally again. Safe to call more than once. */
  release(): void {
    if (this.id === null) return;
    if (this.blocker.isStarted(this.id)) this.blocker.stop(this.id);
    this.id = null;
  }

  private hold(): void {
    if (this.active) return;
    // 'prevent-display-sleep' keeps the screen on and the system awake;
    // 'prevent-app-suspension' would let the screen go off, hiding the overlay.
    this.id = this.blocker.start('prevent-display-sleep');
  }
}
