import { useState, type FormEvent } from 'react';
import { HR_ERG_FTP_MAX, HR_ERG_FTP_MIN, validateHrErgFtp } from '../../core';

const toPercent = (fraction: number) => String(Math.round(fraction * 100));

/**
 * The power range heart-rate ERG stays within, in % FTP (#47). Stored as
 * FTP fractions.
 */
export function HeartRateErgForm({ minFtp, maxFtp }: { minFtp: number; maxFtp: number }) {
  const [min, setMin] = useState(toPercent(minFtp));
  const [max, setMax] = useState(toPercent(maxFtp));
  const [saved, setSaved] = useState({ minFtp, maxFtp });
  const [saveError, setSaveError] = useState<string | null>(null);

  if (saved.minFtp !== minFtp || saved.maxFtp !== maxFtp) {
    setSaved({ minFtp, maxFtp });
    setMin(toPercent(minFtp));
    setMax(toPercent(maxFtp));
  }

  const parse = (text: string) => (text.trim() === '' ? Number.NaN : Number(text) / 100);
  const minCheck = validateHrErgFtp(parse(min), 'Minimum power');
  const maxCheck = validateHrErgFtp(parse(max), 'Maximum power');
  const orderError =
    minCheck.ok && maxCheck.ok && minCheck.value >= maxCheck.value
      ? 'Minimum power must be below the maximum'
      : null;
  const error = (!minCheck.ok && minCheck.error) || (!maxCheck.ok && maxCheck.error) || orderError;
  const dirty =
    !error &&
    minCheck.ok &&
    maxCheck.ok &&
    (minCheck.value !== minFtp || maxCheck.value !== maxFtp);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || !minCheck.ok || !maxCheck.ok) return;
    setSaveError(null);
    try {
      const result = await window.api.settings.update({
        hrErgMinFtp: minCheck.value,
        hrErgMaxFtp: maxCheck.value,
      });
      if (!result.ok) setSaveError(Object.values(result.errors).join('. '));
    } catch (e) {
      setSaveError(`Could not save: ${String(e)}`);
    }
  }

  return (
    <form className="row hr-erg" onSubmit={(e) => void save(e)}>
      <label htmlFor="hr-erg-min">HR ERG power</label>
      <input
        id="hr-erg-min"
        type="number"
        inputMode="numeric"
        min={HR_ERG_FTP_MIN * 100}
        max={HR_ERG_FTP_MAX * 100}
        step={1}
        value={min}
        aria-label="Minimum power, % FTP"
        aria-invalid={!minCheck.ok || orderError !== null}
        onChange={(e) => setMin(e.target.value)}
      />
      <span>–</span>
      <input
        id="hr-erg-max"
        type="number"
        inputMode="numeric"
        min={HR_ERG_FTP_MIN * 100}
        max={HR_ERG_FTP_MAX * 100}
        step={1}
        value={max}
        aria-label="Maximum power, % FTP"
        aria-invalid={!maxCheck.ok || orderError !== null}
        onChange={(e) => setMax(e.target.value)}
      />
      <span className="unit">% FTP</span>
      <button type="submit" disabled={!dirty}>
        Save
      </button>
      <span className="muted">
        In heart-rate steps the trainer's power is adjusted to hold the target, within this range.
      </span>
      {(error || saveError) && <p className="error">{error ?? saveError}</p>}
    </form>
  );
}
