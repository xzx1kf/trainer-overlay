import { useEffect, useState } from 'react';
import type { RideUploadStatus as Status } from '../../preload/api';

/** Follow one saved ride's upload to intervals.icu. `null` while it isn't being uploaded. */
function useRideUpload(path: string): Status | null {
  const [status, setStatus] = useState<{ path: string; value: Status | null } | null>(null);

  useEffect(() => {
    let live = true;
    const offUpload = window.api.intervals.onUpload((s) => {
      if (s.path === path) setStatus({ path, value: s });
    });
    void window.api.intervals.getUpload(path).then((s) => {
      // Don't overwrite a newer pushed status with this first answer.
      if (live) setStatus((current) => (current?.path === path ? current : { path, value: s }));
    });
    return () => {
      live = false;
      offUpload();
    };
  }, [path]);

  return status?.path === path ? status.value : null;
}

/** "Uploaded to intervals.icu", with a link; or why not, and a way to try again. */
export function RideUploadStatus({ path }: { path: string }) {
  const status = useRideUpload(path);
  if (!status) return null;
  switch (status.state) {
    case 'pending':
    case 'uploading':
      return <p className="muted">Uploading to intervals.icu…</p>;
    case 'uploaded':
      return (
        <p className="muted">
          {status.duplicate ? 'Already on intervals.icu' : 'Uploaded to intervals.icu'}
          {status.activityUrl && (
            <>
              {' · '}
              <a href={status.activityUrl} target="_blank" rel="noreferrer">
                view the activity
              </a>
            </>
          )}
        </p>
      );
    case 'failed':
      return (
        <p className="error">
          Upload to intervals.icu failed: {status.error}
          {status.willRetry ? ' (will try again)' : ''}{' '}
          <button onClick={() => void window.api.intervals.retryUpload(path)}>Try again</button>
        </p>
      );
  }
}
