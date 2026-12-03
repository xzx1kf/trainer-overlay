import { useEffect, useState, type FormEvent } from 'react';
import { MAX_INTERVALS_KEY_LENGTH, type IntervalsAccount } from '../../preload/api';

/**
 * Connect intervals.icu with a personal API key so rides upload when saved.
 * The key goes to the main process, which tests it and stores it encrypted;
 * this page never gets it back.
 */
export function IntervalsPanel({ autoUpload }: { autoUpload: boolean }) {
  const [account, setAccount] = useState<IntervalsAccount | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.api.intervals.getAccount().then(setAccount);
    return window.api.intervals.onAccount(setAccount);
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await window.api.intervals.setKey(key);
      if (result.ok) {
        setAccount(result.account);
        setKey('');
      } else {
        setError(result.error);
      }
    } finally {
      setBusy(false);
    }
  }

  if (!account) return null;

  return (
    <section className="intervals">
      <h2>intervals.icu</h2>
      {account.connected ? (
        <>
          <p>
            Connected as <strong>{account.athleteName}</strong>{' '}
            <span className="muted">({account.athleteId})</span>{' '}
            <button onClick={() => void window.api.intervals.removeKey()}>Remove key</button>
          </p>
          <label className="toggle">
            <input
              type="checkbox"
              checked={autoUpload}
              onChange={(e) =>
                void window.api.settings.update({ intervalsAutoUpload: e.target.checked })
              }
            />
            Upload each ride when it's saved
          </label>
        </>
      ) : (
        <form className="row" onSubmit={(e) => void save(e)}>
          <label htmlFor="intervals-key">API key</label>
          <input
            id="intervals-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={MAX_INTERVALS_KEY_LENGTH}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            className="key-input"
          />
          <button type="submit" disabled={busy || key.trim() === ''}>
            {busy ? 'Testing…' : 'Save & test'}
          </button>
          <p className="muted hint">
            Find it on intervals.icu under Settings → Developer Settings. It's stored encrypted on
            this computer and only sent to intervals.icu.
            {!account.secureStorage && ' This computer cannot store it securely right now.'}
          </p>
          {error && <p className="error">{error}</p>}
        </form>
      )}
    </section>
  );
}
