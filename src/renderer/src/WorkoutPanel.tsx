import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  loadWorkoutFile,
  plannedWorkoutToWorkout,
  type PlannedWorkout,
  type WorkoutLoad,
} from '../../core';
import { MAX_WORKOUT_FILE_BYTES } from '../../preload/api';
import { PlannedWorkouts } from './PlannedWorkouts';
import { sampleWorkout } from './sampleWorkout';
import { WorkoutCard } from './WorkoutCard';
import { WorkoutPreview } from './WorkoutPreview';

export type LoadedWorkout = Extract<WorkoutLoad, { ok: true }>;

/**
 * Pick a workout: a planned one from intervals.icu, file dialog,
 * drag-and-drop, or the built-in sample. Shows what will be ridden, or why
 * a file couldn't be used. `children` (the start bar) go at the bottom.
 */
export function WorkoutPanel({
  loaded,
  onLoaded,
  ftp,
  children,
}: {
  loaded: LoadedWorkout | null;
  onLoaded: (loaded: LoadedWorkout) => void;
  ftp: number;
  children?: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // The planned workout picked last, and the FTP it was last converted with.
  const [planned, setPlanned] = useState<PlannedWorkout | null>(null);
  const convertedFtp = useRef<number | null>(null);
  const loadedEventId = loaded?.workout.source?.intervalsEventId;

  // A planned workout keeps its watts: convert it again when FTP changes.
  useEffect(() => {
    if (!planned || planned.eventId !== loadedEventId || convertedFtp.current === ftp) return;
    convertedFtp.current = ftp;
    const result = plannedWorkoutToWorkout(planned, ftp);
    if (result.ok) onLoaded(result);
  }, [ftp, planned, loadedEventId, onLoaded]);

  function accept(result: WorkoutLoad) {
    if (result.ok) {
      setError(null);
      onLoaded(result);
    } else {
      // Keep whatever was open before; just say why this one didn't load.
      setError(result.error);
    }
  }

  function pick(workout: PlannedWorkout) {
    setPlanned(workout);
    convertedFtp.current = ftp;
    accept(plannedWorkoutToWorkout(workout, ftp));
  }

  /** Open today's planned ride, unless something else was picked meanwhile. */
  function offerToday(workout: PlannedWorkout) {
    if (!loaded) pick(workout);
  }

  async function openDialog() {
    setError(null);
    try {
      const file = await window.api.workout.openFile();
      if (file) accept(loadWorkoutFile(file.fileName, file.text));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (!file) return;
    if (file.size > MAX_WORKOUT_FILE_BYTES) {
      setError(`${file.name} is too large for a workout file (${file.size} bytes).`);
      return;
    }
    accept(loadWorkoutFile(file.name, await file.text()));
  }

  return (
    <section
      className={dragging ? 'workout-panel dragging' : 'workout-panel'}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => void onDrop(e)}
    >
      <PlannedWorkouts
        selectedEventId={loadedEventId}
        ftp={ftp}
        onPick={pick}
        onToday={offerToday}
        onOpenFile={() => void openDialog()}
      >
        {loaded && loadedEventId === undefined && (
          <li>
            <WorkoutCard
              day={loaded.fileName}
              name={loaded.workout.name}
              workout={loaded.workout}
              selected
            />
          </li>
        )}
      </PlannedWorkouts>

      <div className="stage">
        {error && <p className="notice error">{error}</p>}
        {loaded ? (
          <WorkoutPreview workout={loaded.workout} ftp={ftp} warnings={loaded.warnings} />
        ) : (
          <div className="empty">
            <h1>What are you riding?</h1>
            <p>
              Pick a planned workout, open a .zwo file or drop one here, or{' '}
              <button
                className="link"
                onClick={() =>
                  accept({ ok: true, fileName: 'Sample', workout: sampleWorkout, warnings: [] })
                }
              >
                try the sample workout
              </button>
              .
            </p>
          </div>
        )}
      </div>
      {children}
    </section>
  );
}
