import { useEffect, useState } from 'react';
import {
  ErgController,
  WorkoutPlayer,
  type ErgMode,
  type PlayerSnapshot,
  type Trainer,
  type Workout,
} from '../../core';
import type { RideCommand } from '../../preload/api';

/** How often the player is ticked and the view refreshed. */
const TICK_MS = 250;

interface Ride {
  /** Distinguishes one ride from the next (e.g. to clear the power trace). */
  id: number;
  trainer: Trainer;
  player: WorkoutPlayer;
  erg: ErgController;
}

export interface RideView {
  id: number;
  /** The workout being ridden (fixed for the ride, whatever is opened later). */
  workout: Workout;
  snapshot: PlayerSnapshot;
  mode: ErgMode;
  /** Last command the trainer rejected, if any. */
  error: string | null;
}

export interface RideControls {
  /** `null` until a ride is started. */
  view: RideView | null;
  start(workout: Workout): void;
  pause(): void;
  resume(): void;
  /** Pause when running, resume when paused. */
  togglePause(): void;
  skipForward(): void;
  skipBack(): void;
  /** End the ride and release ERG. */
  stop(): void;
}

let nextRideId = 1;

interface Tracked extends RideView {
  ride: Ride;
}

function viewOf(ride: Ride, error: string | null): Tracked {
  return {
    ride,
    id: ride.id,
    workout: ride.player.workout,
    snapshot: ride.player.snapshot(),
    mode: ride.erg.mode,
    error,
  };
}

/** Run a ride control if the player is in a state that allows it. */
function runCommand(player: WorkoutPlayer, command: RideCommand): void {
  const active = player.state === 'running' || player.state === 'paused';
  switch (command) {
    case 'togglePause':
      if (player.state === 'running') player.pause();
      else if (player.state === 'paused') player.resume();
      break;
    case 'skipForward':
      if (active) player.skipForward();
      break;
    case 'skipBack':
      if (active) player.skipBack();
      break;
  }
}

/**
 * Ride a workout on a trainer: a {@link WorkoutPlayer} ticked every 250 ms
 * and an {@link ErgController} keeping the trainer at its target. A ride
 * belongs to one trainer; switching trainer ends it. Ride controls from the
 * overlay and the global shortcuts arrive via `window.api.ride.onCommand`.
 */
export function useRide(trainer: Trainer, ftp: number): RideControls {
  const [ride, setRide] = useState<Ride | null>(null);
  const [tracked, setTracked] = useState<Tracked | null>(null);
  const current = ride?.trainer === trainer ? ride : null;

  useEffect(() => {
    if (!current) return;
    const { player, erg } = current;
    const refresh = (change: Partial<RideView> = {}) =>
      setTracked((t) => ({ ...viewOf(current, t?.ride === current ? t.error : null), ...change }));
    const offMode = erg.onModeChange(() => refresh());
    const offState = player.onStateChange(() => refresh());
    const offError = erg.onError((e) => refresh({ error: e.message }));
    const offCommand = window.api.ride.onCommand((command) => {
      runCommand(player, command);
      refresh();
    });
    const timer = setInterval(() => {
      player.tick();
      refresh();
    }, TICK_MS);
    return () => {
      clearInterval(timer);
      offMode();
      offState();
      offError();
      offCommand();
      erg.dispose();
    };
  }, [current]);

  useEffect(() => {
    current?.erg.setFtp(ftp);
  }, [current, ftp]);

  const view = current && tracked?.ride === current ? tracked : null;

  /** Run a ride control and show its effect straight away. */
  const control = (command: RideCommand) => () => {
    if (!current) return;
    runCommand(current.player, command);
    setTracked(viewOf(current, view?.error ?? null));
  };

  return {
    view,
    start(workout) {
      const player = new WorkoutPlayer(workout);
      const erg = new ErgController({ player, trainer, ftp });
      const next = { id: nextRideId++, trainer, player, erg };
      setRide(next);
      player.start();
      setTracked(viewOf(next, null));
    },
    pause: () => {
      if (current?.player.state === 'running') control('togglePause')();
    },
    resume: () => {
      if (current?.player.state === 'paused') control('togglePause')();
    },
    togglePause: control('togglePause'),
    skipForward: control('skipForward'),
    skipBack: control('skipBack'),
    stop() {
      if (!current) return;
      current.erg.dispose();
      setRide(null);
      setTracked(null);
      if (trainer.state === 'connected') void trainer.setTargetPower(null).catch(() => {});
    },
  };
}
