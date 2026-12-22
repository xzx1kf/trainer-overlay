import { useEffect, useRef, useState } from 'react';
import {
  encodeActivityFit,
  ErgController,
  RideRecorder,
  WorkoutPlayer,
  type ErgMode,
  type HeartRateErgSettings,
  type LiveData,
  type PlayerSnapshot,
  type Trainer,
  type Workout,
} from '../../core';
import type { RideCommand, SavedRide } from '../../preload/api';

/** How often the player is ticked and the view refreshed. */
const TICK_MS = 250;

interface Ride {
  /** Distinguishes one ride from the next (e.g. to clear the power trace). */
  id: number;
  trainer: Trainer;
  player: WorkoutPlayer;
  erg: ErgController;
  /** Records the ride for the .fit file (#37). */
  recorder: RideRecorder;
  /** The intervals.icu planned workout being ridden: the upload is paired with it (#48). */
  pairedEventId?: number;
  /** Set once saving has begun, so a ride is saved exactly once. */
  saving?: Promise<void>;
}

/** What happened to the last ride's file. */
export type RideSaveStatus =
  | { status: 'saving' }
  | { status: 'saved'; file: SavedRide }
  | { status: 'failed'; error: string }
  /** Ended before anything was recorded: no file. */
  | { status: 'empty' };

export interface RideView {
  id: number;
  /** The workout being ridden (fixed for the ride, whatever is opened later). */
  workout: Workout;
  snapshot: PlayerSnapshot;
  mode: ErgMode;
  /** In-ride intensity (#70): power targets are this multiple of the plan. */
  intensity: number;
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
  /** Raise the workout's power targets by 1 % (#70). */
  intensityUp(): void;
  /** Lower the workout's power targets by 1 %. */
  intensityDown(): void;
  /** End the ride (saving its file) and release ERG. */
  stop(): void;
  /** The last ride's file: saving, saved, or failed. `null` before any ride ended. */
  lastSave: RideSaveStatus | null;
  /** Copy the last ride's file somewhere (save dialog). */
  exportLast(): void;
  /** Show the last ride's file in Explorer. */
  showLastInFolder(): void;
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
    intensity: ride.erg.intensity,
    error,
  };
}

/** Run a ride control if the player is in a state that allows it. */
function runCommand({ player, erg }: Ride, command: RideCommand): void {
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
    case 'intensityUp':
      if (active) erg.adjustIntensity(+1);
      break;
    case 'intensityDown':
      if (active) erg.adjustIntensity(-1);
      break;
  }
}

/** Feed the recorder the ride's current state and the latest live data. */
function record(ride: Ride, live: LiveData | null): void {
  const snapshot = ride.player.snapshot();
  const mode = ride.erg.mode;
  ride.recorder.update({
    wallTimeMs: Date.now(),
    state: snapshot.state,
    stepIndex: snapshot.stepIndex,
    data: live,
    ...(mode.kind === 'erg' || mode.kind === 'heartRate' ? { targetPowerW: mode.watts } : {}),
  });
}

/**
 * End the recording and save it as a .fit file, once per ride. Resolves when
 * the file is written (or saving failed), so closing the window can wait for it.
 */
function finishAndSave(ride: Ride, onStatus: (status: RideSaveStatus) => void): Promise<void> {
  ride.saving ??= (async () => {
    const recording = ride.recorder.finish(Date.now());
    if (!recording || recording.samples.length === 0) {
      onStatus({ status: 'empty' });
      return;
    }
    onStatus({ status: 'saving' });
    try {
      const { version } = await window.api.getAppInfo();
      // Read at save time, so a weight changed mid-ride counts.
      const { riderWeightKg } = await window.api.settings.get();
      const bytes = encodeActivityFit(recording, {
        utcOffsetMinutes: -new Date(recording.startMs).getTimezoneOffset(),
        softwareVersion: version,
        virtualSpeed: { riderMassKg: riderWeightKg },
      });
      const file = await window.api.rides.save(bytes, {
        workoutName: recording.workoutName,
        startMs: recording.startMs,
        ...(ride.pairedEventId !== undefined ? { pairedEventId: ride.pairedEventId } : {}),
      });
      onStatus({ status: 'saved', file });
    } catch (e) {
      onStatus({ status: 'failed', error: e instanceof Error ? e.message : String(e) });
    }
  })();
  return ride.saving;
}

/**
 * Ride a workout on a trainer: a {@link WorkoutPlayer} ticked every 250 ms
 * and an {@link ErgController} keeping the trainer at its target. A ride
 * belongs to one trainer; switching trainer ends it. Ride controls from the
 * overlay and the global shortcuts arrive via `window.api.ride.onCommand`.
 */
export function useRide(
  trainer: Trainer,
  ftp: number,
  heartRateErg: HeartRateErgSettings,
  live: LiveData | null,
): RideControls {
  const [ride, setRide] = useState<Ride | null>(null);
  const [tracked, setTracked] = useState<Tracked | null>(null);
  const [lastSave, setLastSave] = useState<RideSaveStatus | null>(null);
  const current = ride?.trainer === trainer ? ride : null;
  // The tick reads the latest live data from here rather than re-subscribing on every sample.
  const liveRef = useRef(live);
  useEffect(() => {
    liveRef.current = live;
  }, [live]);

  useEffect(() => {
    if (!current) return;
    const { player, erg } = current;
    const refresh = (change: Partial<RideView> = {}) =>
      setTracked((t) => ({ ...viewOf(current, t?.ride === current ? t.error : null), ...change }));
    const step = () => {
      record(current, liveRef.current);
      if (player.state === 'finished') void finishAndSave(current, setLastSave);
    };
    const offMode = erg.onModeChange(() => refresh());
    const offState = player.onStateChange(() => {
      step();
      refresh();
    });
    const offError = erg.onError((e) => refresh({ error: e.message }));
    const offCommand = window.api.ride.onCommand((command) => {
      runCommand(current, command);
      step();
      refresh();
    });
    // Closing the app mid-ride: save what was ridden before the window goes.
    const offClose = window.api.lifecycle.onBeforeClose(() => finishAndSave(current, setLastSave));
    const timer = setInterval(() => {
      player.tick();
      // Heart-rate ERG steers by this; with no reading it holds the power.
      erg.updateHeartRate(liveRef.current?.heartRateBpm ?? null);
      step();
      refresh();
    }, TICK_MS);
    return () => {
      clearInterval(timer);
      offMode();
      offState();
      offError();
      offCommand();
      offClose();
      erg.dispose();
    };
  }, [current]);

  useEffect(() => {
    current?.erg.setFtp(ftp);
  }, [current, ftp]);

  const { lthr, minFtpFraction, maxFtpFraction } = heartRateErg;
  useEffect(() => {
    current?.erg.setHeartRateSettings({ lthr, minFtpFraction, maxFtpFraction });
  }, [current, lthr, minFtpFraction, maxFtpFraction]);

  const view = current && tracked?.ride === current ? tracked : null;

  /** Run a ride control and show its effect straight away (called from event handlers). */
  function control(command: RideCommand): void {
    if (!current) return;
    runCommand(current, command);
    record(current, liveRef.current);
    setTracked(viewOf(current, view?.error ?? null));
  }

  const savedPath = lastSave?.status === 'saved' ? lastSave.file.path : null;

  return {
    view,
    start(workout) {
      const player = new WorkoutPlayer(workout);
      const erg = new ErgController({ player, trainer, ftp, heartRate: heartRateErg });
      const recorder = new RideRecorder(workout.name);
      const next: Ride = { id: nextRideId++, trainer, player, erg, recorder };
      const eventId = workout.source?.intervalsEventId;
      if (eventId !== undefined) next.pairedEventId = eventId;
      setRide(next);
      player.start();
      record(next, liveRef.current);
      setTracked(viewOf(next, null));
    },
    pause: () => {
      if (current?.player.state === 'running') control('togglePause');
    },
    resume: () => {
      if (current?.player.state === 'paused') control('togglePause');
    },
    togglePause: () => control('togglePause'),
    skipForward: () => control('skipForward'),
    skipBack: () => control('skipBack'),
    intensityUp: () => control('intensityUp'),
    intensityDown: () => control('intensityDown'),
    stop() {
      if (!current) return;
      void finishAndSave(current, setLastSave);
      current.erg.dispose();
      setRide(null);
      setTracked(null);
      if (trainer.state === 'connected') void trainer.setTargetPower(null).catch(() => {});
    },
    lastSave,
    exportLast() {
      if (savedPath) void window.api.rides.exportFile(savedPath).catch(() => {});
    },
    showLastInFolder() {
      if (savedPath) void window.api.rides.showInFolder(savedPath).catch(() => {});
    },
  };
}
