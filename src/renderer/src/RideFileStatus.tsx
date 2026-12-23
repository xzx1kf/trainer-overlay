import { RideUploadStatus } from './RideUploadStatus';
import type { RideControls } from './useRide';

/** Where the last ride's .fit file went, with ways to get at it. */
export function RideFileStatus({ ride }: { ride: RideControls }) {
  const save = ride.lastSave;
  if (!save) return null;
  switch (save.status) {
    case 'saving':
      return <p className="ride-file muted">Saving the ride…</p>;
    case 'empty':
      return <p className="ride-file muted">Nothing was recorded, so no file was saved.</p>;
    case 'failed':
      return <p className="ride-file error">Could not save the ride: {save.error}</p>;
    case 'saved':
      return (
        <div className="ride-file">
          <span>Saved {save.file.fileName}</span>
          <button onClick={ride.exportLast}>Export .fit…</button>
          <button onClick={ride.showLastInFolder}>Show in folder</button>
          <RideUploadStatus path={save.file.path} />
        </div>
      );
  }
}
