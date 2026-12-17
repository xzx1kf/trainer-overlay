import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  formatDuration,
  loadWorkoutFile,
  plannedWorkoutToWorkout,
  summarizeWorkout,
  type PlannedWorkout,
  type Workout,
  type WorkoutLoad,
} from '../../core';
import { MAX_WORKOUT_FILE_BYTES } from '../../preload/api';
import { PlannedWorkouts } from './PlannedWorkouts';
import { sampleWorkout } from './sampleWorkout';
import { WorkoutPreview } from './WorkoutPreview';

export type LoadedWorkout = Extract<WorkoutLoad, { ok: true }>;

/** One line: duration, estimated IF/TSS, and what the estimate leaves out. */
function SummaryLine({ workout }: { workout: Workout }) {
  const s = summarizeWorkout(workout);
  const parts = [formatDuration(s.totalSec), `${s.stepCount} steps`];
  if (s.intensityFactor !== undefined && s.tss !== undefined) {
    parts.push(`IF ${s.intensityFactor.toFixed(2)}`, `TSS ≈ ${Math.round(s.tss)}`);
  }
  const unestimated = s.heartRateSec + s.freeSec;
  return (
    <p>
      {parts.join(' · ')}
      {unestimated > 0 && (
        <span className="muted">
          {' '}
          (estimate excludes {formatDuration(unestimated)} of HR / free-ride steps)
        </span>
      )}
    </p>
  );
}

/**
 * Pick a workout: a planned one from intervals.icu, file dialog,
 * drag-and-drop, or the built-in sample. Shows what will be ridden, or why
 * a file couldn't be used. `children` (the Start button) go under the preview.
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
      <h1>What are you riding?</h1>
      <PlannedWorkouts selectedEventId={loadedEventId} onPick={pick}>
        <li>
          <button className="workout-card open-card" onClick={() => void openDialog()}>
            <span className="card-name">Open .zwo file…</span>
            <span className="card-meta">or drop one anywhere here</span>
          </button>
        </li>
      </PlannedWorkouts>
      <div className="row">
        <button
          className="link"
          onClick={() =>
            accept({ ok: true, fileName: '(sample)', workout: sampleWorkout, warnings: [] })
          }
        >
          use the sample workout
        </button>
      </div>
      {error && <p className="error">{error}</p>}

      <div className="workout-details">
        {loaded ? (
          <>
            <WorkoutPreview workout={loaded.workout} ftp={ftp} />
            <SummaryLine workout={loaded.workout} />
            {loaded.warnings.length > 0 && (
              <ul className="warnings">
                {loaded.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
            {loaded.workout.description && (
              <p className="muted description">{loaded.workout.description}</p>
            )}
            <p className="muted">From {loaded.fileName}</p>
          </>
        ) : (
          <p className="muted">No workout open.</p>
        )}
        {children}
      </div>
    </section>
  );
}
