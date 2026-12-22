import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { plannedWorkoutToWorkout, type PlannedWorkout } from '../../core';
import type { PlannedWorkoutsResult } from '../../preload/api';
import { WorkoutCard } from './WorkoutCard';

/** "Today", "Tomorrow", else e.g. "Fri 18 Dec". `date` and `today` are yyyy-MM-dd. */
export function plannedDayLabel(date: string, today: string): string {
  const day = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const diff = Math.round((day(date) - day(today)) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return new Date(day(date)).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

/**
 * "Planned on intervals.icu" (#48): the rider's planned rides for today and
 * the next days, from the calendar via the stored API key, as cards.
 * Picking one loads it like an opened .zwo. The first ride planned for today
 * is offered through `onToday` when the list first loads. `children` are more
 * cards after the planned ones (e.g. an opened file).
 */
export function PlannedWorkouts({
  selectedEventId,
  ftp,
  onPick,
  onToday,
  onOpenFile,
  children,
}: {
  /** The planned workout currently loaded, if any. */
  selectedEventId: number | undefined;
  /** To turn planned watts into the profile on each card. */
  ftp: number;
  onPick: (planned: PlannedWorkout) => void;
  onToday: (planned: PlannedWorkout) => void;
  /** Choose a .zwo file instead. */
  onOpenFile: () => void;
  children?: ReactNode;
}) {
  const [result, setResult] = useState<PlannedWorkoutsResult | null>(null);
  const [loading, setLoading] = useState(false);

  const onTodayRef = useRef(onToday);
  useEffect(() => {
    onTodayRef.current = onToday;
  }, [onToday]);

  /** Ask main for the list; never rejects. */
  const fetchList = useCallback(
    () =>
      window.api.intervals.listPlanned().catch((e: unknown): PlannedWorkoutsResult => ({
        ok: false,
        reason: 'error',
        error: e instanceof Error ? e.message : String(e),
      })),
    [],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    setResult(await fetchList());
    setLoading(false);
  }, [fetchList]);

  // On opening, and again when the API key is added, changed or removed.
  useEffect(() => {
    void fetchList().then((r) => {
      setResult(r);
      const today = r.ok ? r.workouts.find((p) => p.date === r.oldest) : undefined;
      if (today) onTodayRef.current(today);
    });
    return window.api.intervals.onAccount(() => void refresh());
  }, [fetchList, refresh]);

  const message =
    result === null ? (
      <p className="muted">Loading…</p>
    ) : !result.ok ? (
      <p className={result.reason === 'no-key' ? 'muted' : 'error'}>{result.error}</p>
    ) : result.workouts.length === 0 ? (
      <p className="muted">
        No rides planned from {plannedDayLabel(result.oldest, result.oldest).toLowerCase()} to{' '}
        {plannedDayLabel(result.newest, result.oldest)}.
      </p>
    ) : null;

  return (
    <nav className="planned" aria-label="Workouts">
      <ul className="workout-cards">
        {result?.ok &&
          result.workouts.map((p) => {
            const converted = plannedWorkoutToWorkout(p, ftp);
            return (
              <li key={p.eventId}>
                <WorkoutCard
                  day={plannedDayLabel(p.date, result.oldest)}
                  name={p.name}
                  workout={converted.ok ? converted.workout : null}
                  selected={p.eventId === selectedEventId}
                  onPick={() => onPick(p)}
                />
              </li>
            );
          })}
        {children}
        <li className="card-actions">
          {result?.ok !== false || result.reason !== 'no-key' ? (
            <button className="link" disabled={loading} onClick={() => void refresh()}>
              {loading ? 'Refreshing…' : 'Refresh plan'}
            </button>
          ) : null}
          <button className="link" title="Or drop a file on this window" onClick={onOpenFile}>
            Open .zwo file…
          </button>
        </li>
      </ul>
      {message && <div className="planned-status">{message}</div>}
    </nav>
  );
}
