import { useState, type FormEvent } from 'react';
import { HR_MAX, HR_MIN, validateHeartRate } from '../../core';

/**
 * Resting and max heart rate: the bottom and top of the HR line on the graph
 * (and later, the basis for heart-rate targets).
 */
export function HeartRateRangeForm({ restingHr, maxHr }: { restingHr: number; maxHr: number }) {
  // Edits are local until saved; saved values come back via settings.onChanged.
  const [resting, setResting] = useState(String(restingHr));
  const [max, setMax] = useState(String(maxHr));
  const [saved, setSaved] = useState({ restingHr, maxHr });
  const [saveError, setSaveError] = useState<string | null>(null);

  // Follow changes saved elsewhere.
  if (saved.restingHr !== restingHr || saved.maxHr !== maxHr) {
    setSaved({ restingHr, maxHr });
    setResting(String(restingHr));
    setMax(String(maxHr));
  }

  const parse = (text: string) => (text.trim() === '' ? Number.NaN : Number(text));
  const restingCheck = validateHeartRate(parse(resting), 'Resting heart rate');
  const maxCheck = validateHeartRate(parse(max), 'Max heart rate');
  const orderError =
    restingCheck.ok && maxCheck.ok && restingCheck.value >= maxCheck.value
      ? 'Resting heart rate must be below max heart rate'
      : null;
  const error =
    (!restingCheck.ok && restingCheck.error) || (!maxCheck.ok && maxCheck.error) || orderError;
  const dirty =
    !error &&
    restingCheck.ok &&
    maxCheck.ok &&
    (restingCheck.value !== restingHr || maxCheck.value !== maxHr);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || !restingCheck.ok || !maxCheck.ok) return;
    setSaveError(null);
    try {
      const result = await window.api.settings.update({
        restingHr: restingCheck.value,
        maxHr: maxCheck.value,
      });
      if (!result.ok) setSaveError(Object.values(result.errors).join('. '));
    } catch (e) {
      setSaveError(`Could not save: ${String(e)}`);
    }
  }

  return (
    <form className="row hr-range" onSubmit={(e) => void save(e)}>
      <label htmlFor="resting-hr">Resting HR</label>
      <input
        id="resting-hr"
        type="number"
        inputMode="numeric"
        min={HR_MIN}
        max={HR_MAX}
        step={1}
        value={resting}
        aria-invalid={!restingCheck.ok || orderError !== null}
        onChange={(e) => setResting(e.target.value)}
      />
      <label htmlFor="max-hr">Max HR</label>
      <input
        id="max-hr"
        type="number"
        inputMode="numeric"
        min={HR_MIN}
        max={HR_MAX}
        step={1}
        value={max}
        aria-invalid={!maxCheck.ok || orderError !== null}
        onChange={(e) => setMax(e.target.value)}
      />
      <span className="unit">bpm</span>
      <button type="submit" disabled={!dirty}>
        Save
      </button>
      <span className="muted">The graph's HR line runs from resting (bottom) to max (top).</span>
      {(error || saveError) && <p className="error">{error ?? saveError}</p>}
    </form>
  );
}
