import { useState, type FormEvent } from 'react';
import {
  FTP_MAX,
  FTP_MIN,
  validateFtp,
  validateRiderWeight,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  type SettingsPatch,
  type Validation,
} from '../../core';

interface NumberSettingProps {
  id: string;
  label: string;
  unit: string;
  value: number;
  /** Input step, e.g. 1 for whole watts or 0.1 for kg. */
  step: number;
  min: number;
  max: number;
  validate(value: unknown): Validation<number>;
  patch(value: number): SettingsPatch;
}

/** One number setting with its own Save button and validation message. */
function NumberSettingForm(props: NumberSettingProps) {
  const { id, label, unit, value, step, min, max, validate, patch } = props;
  // Edits are local until saved; the saved value comes back via onChanged.
  const [draft, setDraft] = useState(String(value));
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState(value);

  // Follow changes saved elsewhere (another window) when not mid-edit.
  if (value !== lastSaved) {
    setLastSaved(value);
    setDraft(String(value));
  }

  const validation = validate(draft.trim() === '' ? Number.NaN : Number(draft));
  const dirty = validation.ok && validation.value !== value;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!validation.ok) return;
    setSaveError(null);
    try {
      const result = await window.api.settings.update(patch(validation.value));
      if (!result.ok) setSaveError(Object.values(result.errors).join('. '));
    } catch (error) {
      setSaveError(`Could not save: ${String(error)}`);
    }
  }

  return (
    <form className="ftp-form" onSubmit={(event) => void save(event)}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        inputMode={step < 1 ? 'decimal' : 'numeric'}
        min={min}
        max={max}
        step={step}
        value={draft}
        aria-invalid={!validation.ok}
        aria-describedby={`${id}-help`}
        onChange={(event) => setDraft(event.target.value)}
      />
      <span className="unit">{unit}</span>
      <button type="submit" disabled={!dirty}>
        Save
      </button>
      <p id={`${id}-help`} className={validation.ok && !saveError ? 'muted' : 'error'}>
        {saveError ?? (validation.ok ? `${min}–${max} ${unit}` : validation.error)}
      </p>
    </form>
  );
}

export function FtpForm({ ftp }: { ftp: number }) {
  return (
    <NumberSettingForm
      id="ftp"
      label="FTP"
      unit="W"
      value={ftp}
      step={1}
      min={FTP_MIN}
      max={FTP_MAX}
      validate={validateFtp}
      patch={(value) => ({ ftp: value })}
    />
  );
}

/** Rider weight: for virtual speed and distance in saved rides. */
export function WeightForm({ weightKg }: { weightKg: number }) {
  return (
    <NumberSettingForm
      id="rider-weight"
      label="Weight"
      unit="kg"
      value={weightKg}
      step={0.1}
      min={WEIGHT_MIN_KG}
      max={WEIGHT_MAX_KG}
      validate={validateRiderWeight}
      patch={(value) => ({ riderWeightKg: value })}
    />
  );
}
