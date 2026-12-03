import { useEffect, useState } from 'react';
import {
  ErgController,
  WorkoutPlayer,
  type ErgMode,
  type PlayerSnapshot,
  type Trainer,
  type Workout,
} from '../../core';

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
  snapshot: PlayerSnapshot;
  mode: ErgMode;
  /** Last command the trainer rejected, if any. */
  error: string | null;
}

export interface RideControls {
  /** `null` until a ride is started. */
  view: RideView | null;
  start(): void;
  pause(): void;
  resume(): void;
  skipForward(): void;
  skipBack(): void;
  /** End the ride and release ERG. */
  stop(): void;
}

let nextRideId = 1;

interface Tracked extends RideView {
  ride: Ride;
}

/**
 * Ride a workout on a trainer: a {@link WorkoutPlayer} ticked every 250 ms
 * and an {@link ErgController} keeping the trainer at its target. A ride
 * belongs to one trainer; switching trainer ends it.
 */
export function useRide(trainer: Trainer, workout: Workout, ftp: number): RideControls {
  const [ride, setRide] = useState<Ride | null>(null);
  const [tracked, setTracked] = useState<Tracked | null>(null);
  const current = ride?.trainer === trainer ? ride : null;

  useEffect(() => {
    if (!current) return;
    const { player, erg } = current;
    const refresh = (change: Partial<RideView> = {}) =>
      setTracked((t) => ({
        ride: current,
        id: current.id,
        snapshot: player.snapshot(),
        mode: erg.mode,
        error: t?.ride === current ? t.error : null,
        ...change,
      }));
    const offMode = erg.onModeChange(() => refresh());
    const offState = player.onStateChange(() => refresh());
    const offError = erg.onError((e) => refresh({ error: e.message }));
    const timer = setInterval(() => {
      player.tick();
      refresh();
    }, TICK_MS);
    return () => {
      clearInterval(timer);
      offMode();
      offState();
      offError();
      erg.dispose();
    };
  }, [current]);

  useEffect(() => {
    current?.erg.setFtp(ftp);
  }, [current, ftp]);

  const view = current && tracked?.ride === current ? tracked : null;

  /** Run a player control and show its effect straight away. */
  const control = (action: (player: WorkoutPlayer) => void) => () => {
    if (!current) return;
    action(current.player);
    setTracked({
      ride: current,
      id: current.id,
      snapshot: current.player.snapshot(),
      mode: current.erg.mode,
      error: view?.error ?? null,
    });
  };

  return {
    view,
    start() {
      const player = new WorkoutPlayer(workout);
      const erg = new ErgController({ player, trainer, ftp });
      const next = { id: nextRideId++, trainer, player, erg };
      setRide(next);
      player.start();
      setTracked({
        ride: next,
        id: next.id,
        snapshot: player.snapshot(),
        mode: erg.mode,
        error: null,
      });
    },
    pause: control((p) => p.pause()),
    resume: control((p) => p.resume()),
    skipForward: control((p) => p.skipForward()),
    skipBack: control((p) => p.skipBack()),
    stop() {
      if (!current) return;
      current.erg.dispose();
      setRide(null);
      setTracked(null);
      if (trainer.state === 'connected') void trainer.setTargetPower(null).catch(() => {});
    },
  };
}
