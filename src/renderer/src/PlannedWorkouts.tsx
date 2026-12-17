import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { formatDuration, type PlannedWorkout } from '../../core';
import type { PlannedWorkoutsResult } from '../../preload/api';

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
 * Picking one loads it like an opened .zwo. `children` are more cards after
 * the planned ones (e.g. "Open .zwo file…").
 */
export function PlannedWorkouts({
  selectedEventId,
  onPick,
  children,
}: {
  /** The planned workout currently loaded, if any. */
  selectedEventId: number | undefined;
  onPick: (planned: PlannedWorkout) => void;
  children?: ReactNode;
}) {
  const [result, setResult] = useState<PlannedWorkoutsResult | null>(null);
  const [loading, setLoading] = useState(false);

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
    void fetchList().then(setResult);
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
    <div className="planned">
      <div className="row">
        <h2>Planned on intervals.icu</h2>
        {result?.ok !== false || result.reason !== 'no-key' ? (
          <button className="link" disabled={loading} onClick={() => void refresh()}>
            {loading ? 'loading…' : 'refresh'}
          </button>
        ) : null}
      </div>
      {message}
      <ul className="workout-cards">
        {result?.ok &&
          result.workouts.map((p) => {
            const selected = p.eventId === selectedEventId;
            const meta = [
              p.durationSec !== undefined ? formatDuration(p.durationSec) : null,
              p.load !== undefined ? `load ${p.load}` : null,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <li key={p.eventId}>
                <button
                  className={selected ? 'workout-card selected' : 'workout-card'}
                  aria-pressed={selected}
                  onClick={() => onPick(p)}
                >
                  <span className="card-day">{plannedDayLabel(p.date, result.oldest)}</span>
                  <span className="card-name">{p.name}</span>
                  {meta && <span className="card-meta">{meta}</span>}
                </button>
              </li>
            );
          })}
        {children}
      </ul>
    </div>
  );
}
