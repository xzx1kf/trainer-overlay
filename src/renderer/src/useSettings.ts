import { useEffect, useState } from 'react';
import type { Settings } from '../../core';

/** Current settings, kept in sync with changes made from any window. */
export function useSettings(): Settings | null {
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = window.api.settings.onChanged(setSettings);
    void window.api.settings.get().then((initial) => {
      // A change event may have arrived first; keep the newer value.
      if (active) setSettings((current) => current ?? initial);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return settings;
}
