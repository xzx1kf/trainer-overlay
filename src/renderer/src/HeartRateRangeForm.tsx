import { useState, type FormEvent } from 'react';
import { checkHeartRateOrder, HR_MAX, HR_MIN, validateHeartRate } from '../../core';

interface HeartRates {
  restingHr: number;
  lthr: number;
  maxHr: number;
}

const FIELDS = [
  { key: 'restingHr', id: 'resting-hr', label: 'Resting HR', what: 'Resting heart rate' },
  { key: 'lthr', id: 'lthr', label: 'LTHR', what: 'LTHR' },
  { key: 'maxHr', id: 'max-hr', label: 'Max HR', what: 'Max heart rate' },
] as const;

const asText = (hr: HeartRates) => ({
  restingHr: String(hr.restingHr),
  lthr: String(hr.lthr),
  maxHr: String(hr.maxHr),
});

/**
 * Resting, threshold and max heart rate: resting and max are the bottom and
 * top of the HR line on the graph; LTHR turns % LTHR targets into bpm.
 */
export function HeartRateRangeForm({ restingHr, lthr, maxHr }: HeartRates) {
  // Edits are local until saved; saved values come back via settings.onChanged.
  const [text, setText] = useState(() => asText({ restingHr, lthr, maxHr }));
  const [saved, setSaved] = useState<HeartRates>({ restingHr, lthr, maxHr });
  const [saveError, setSaveError] = useState<string | null>(null);

  // Follow changes saved elsewhere.
  if (saved.restingHr !== restingHr || saved.lthr !== lthr || saved.maxHr !== maxHr) {
    setSaved({ restingHr, lthr, maxHr });
    setText(asText({ restingHr, lthr, maxHr }));
  }

  const parse = (value: string) => (value.trim() === '' ? Number.NaN : Number(value));
  const checks = Object.fromEntries(
    FIELDS.map((f) => [f.key, validateHeartRate(parse(text[f.key]), f.what)]),
  ) as Record<keyof HeartRates, ReturnType<typeof validateHeartRate>>;
  const values =
    checks.restingHr.ok && checks.lthr.ok && checks.maxHr.ok
      ? { restingHr: checks.restingHr.value, lthr: checks.lthr.value, maxHr: checks.maxHr.value }
      : null;
  const orderError = values && checkHeartRateOrder(values);
  const fieldError = FIELDS.map((f) => checks[f.key]).find((c) => !c.ok);
  const error = (fieldError && !fieldError.ok && fieldError.error) || orderError;
  const dirty =
    !error &&
    values !== null &&
    (values.restingHr !== restingHr || values.lthr !== lthr || values.maxHr !== maxHr);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || !values) return;
    setSaveError(null);
    try {
      const result = await window.api.settings.update(values);
      if (!result.ok) setSaveError(Object.values(result.errors).join('. '));
    } catch (e) {
      setSaveError(`Could not save: ${String(e)}`);
    }
  }

  return (
    <form className="row hr-range" onSubmit={(e) => void save(e)}>
      {FIELDS.map((f) => (
        <span key={f.key} className="field">
          <label htmlFor={f.id}>{f.label}</label>
          <input
            id={f.id}
            type="number"
            inputMode="numeric"
            min={HR_MIN}
            max={HR_MAX}
            step={1}
            value={text[f.key]}
            aria-invalid={!checks[f.key].ok || orderError !== null}
            onChange={(e) => setText((t) => ({ ...t, [f.key]: e.target.value }))}
          />
        </span>
      ))}
      <span className="unit">bpm</span>
      <button type="submit" disabled={!dirty}>
        Save
      </button>
      <span className="muted">
        The graph's HR line runs from resting (bottom) to max (top). LTHR sets % LTHR targets.
      </span>
      {(error || saveError) && <p className="error">{error ?? saveError}</p>}
    </form>
  );
}
