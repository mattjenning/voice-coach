import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import { noPasses, parseOctave, parsePasses, type Octave, type Passes, type Song } from '@/lib/song';

/**
 * How many clean passes each line of a song has, kept on the phone between
 * visits. Saving is best effort: if the phone refuses, the counts still hold
 * until the app closes.
 */
export function usePasses(song: Song): { passes: Passes; save: (next: Passes) => void } {
  const key = `voice-coach/song/${song.id}/v1`;
  const [passes, setPasses] = useState<Passes>(() => noPasses(song));

  useEffect(() => {
    let current = true;
    AsyncStorage.getItem(key)
      .then((text) => {
        if (current) setPasses(parsePasses(song, text));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [key, song]);

  const save = (next: Passes) => {
    setPasses(next);
    AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => {});
  };

  return { passes, save };
}

/**
 * Which octave a song is sung in, kept on the phone so it stays chosen.
 * Clean passes are shared across octaves: the scoring already accepts any octave.
 */
export function useSongOctave(song: Song): { octave: Octave; choose: (next: Octave) => void } {
  const key = `voice-coach/song/${song.id}/octave/v1`;
  const [octave, setOctave] = useState<Octave>(0);

  useEffect(() => {
    let current = true;
    AsyncStorage.getItem(key)
      .then((text) => {
        if (current) setOctave(parseOctave(text));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [key]);

  const choose = (next: Octave) => {
    setOctave(next);
    AsyncStorage.setItem(key, String(next)).catch(() => {});
  };

  return { octave, choose };
}
