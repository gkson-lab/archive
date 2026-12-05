// openbot's own look, and whether the window is phone-sized.
import { useSyncExternalStore } from 'react';
import type { Look } from './types.ts';

/** Anthracite body, sky-blue eyes, an orange antenna. */
export const OPENBOT_LOOK: Look = { body: '#1b1e22', eyes: '#47c7fc', accent: '#ff8000', finish: 'gloss', gear: 'antenna' };

export const NARROW = '(max-width: 760px)';

/** A phone-sized window: the rail and chat list become a drawer, the side panel a sheet from the bottom. */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    (f) => {
      const m = window.matchMedia(NARROW);
      m.addEventListener('change', f);
      return () => m.removeEventListener('change', f);
    },
    () => window.matchMedia(NARROW).matches,
  );
}
