import { useState, type FormEvent } from 'react';
import { FTP_MAX, FTP_MIN, validateFtp } from '../../core';

export function FtpForm({ ftp }: { ftp: number }) {
  // Edits are local until saved; the saved value comes back via onChanged.
  const [draft, setDraft] = useState(String(ftp));
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState(ftp);

  // Follow changes saved elsewhere (another window) when not mid-edit.
  if (ftp !== lastSaved) {
    setLastSaved(ftp);
    setDraft(String(ftp));
  }

  const validation = validateFtp(draft.trim() === '' ? Number.NaN : Number(draft));
  const dirty = validation.ok && validation.value !== ftp;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!validation.ok) return;
    setSaveError(null);
    try {
      const result = await window.api.settings.update({ ftp: validation.value });
      if (!result.ok) setSaveError(Object.values(result.errors).join('. '));
    } catch (error) {
      setSaveError(`Could not save: ${String(error)}`);
    }
  }

  return (
    <form className="ftp-form" onSubmit={(event) => void save(event)}>
      <label htmlFor="ftp">FTP</label>
      <input
        id="ftp"
        type="number"
        inputMode="numeric"
        min={FTP_MIN}
        max={FTP_MAX}
        step={1}
        value={draft}
        aria-invalid={!validation.ok}
        aria-describedby="ftp-help"
        onChange={(event) => setDraft(event.target.value)}
      />
      <span className="unit">W</span>
      <button type="submit" disabled={!dirty}>
        Save
      </button>
      <p id="ftp-help" className={validation.ok && !saveError ? 'muted' : 'error'}>
        {saveError ?? (validation.ok ? `${FTP_MIN}–${FTP_MAX} W` : validation.error)}
      </p>
    </form>
  );
}
