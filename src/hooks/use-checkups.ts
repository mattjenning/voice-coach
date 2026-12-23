import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import { NEW_CHECKUPS, parseCheckups, type CheckupLog } from '@/lib/checkup';

const KEY = 'voice-coach/checkups/v1';

/**
 * Every check-up taken, kept on the phone between visits. `reload` reads the
 * saved copy again, for the start screen, which stays open underneath.
 */
export function useCheckups(): {
  log: CheckupLog;
  loaded: boolean;
  save: (next: CheckupLog) => void;
  reload: () => void;
} {
  const [log, setLog] = useState<CheckupLog>(NEW_CHECKUPS);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(() => {
    AsyncStorage.getItem(KEY)
      .then((text) => setLog(parseCheckups(text)))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  useEffect(reload, [reload]);

  const save = (next: CheckupLog) => {
    setLog(next);
    AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
  };

  return { log, loaded, save, reload };
}
