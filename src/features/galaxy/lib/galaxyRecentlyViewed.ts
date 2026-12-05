import type { GalaxyRecentEntry } from '../types';

/**
 * "Recently viewed" history for the Galaxy UI Collection.
 *
 * Kept in localStorage, newest first, capped so the list stays useful.
 */

export const GALAXY_RECENT_KEY = 'deku_galaxy_recently_viewed';
export const GALAXY_RECENT_EVENT = 'deku_galaxy_recently_viewed_updated';
export const GALAXY_RECENT_LIMIT = 12;

function readStorage(): GalaxyRecentEntry[] {
  try {
    const raw = localStorage.getItem(GALAXY_RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is GalaxyRecentEntry =>
        !!entry &&
        typeof entry === 'object' &&
        typeof (entry as GalaxyRecentEntry).id === 'string' &&
        typeof (entry as GalaxyRecentEntry).name === 'string'
    );
  } catch {
    return [];
  }
}

function writeStorage(entries: GalaxyRecentEntry[]): void {
  try {
    localStorage.setItem(GALAXY_RECENT_KEY, JSON.stringify(entries));
  } catch {
    /* storage unavailable — history stays in-memory */
  }
}

/** Returns the recently viewed components, newest first. */
export function getGalaxyRecentlyViewed(): GalaxyRecentEntry[] {
  return readStorage();
}

/** Records a component as recently viewed and returns the updated history. */
export function recordGalaxyRecentlyViewed(component: {
  id: string;
  name: string;
  author: string;
}): GalaxyRecentEntry[] {
  const next: GalaxyRecentEntry[] = [
    {
      id: component.id,
      name: component.name,
      author: component.author,
      viewedAt: Date.now(),
    },
    ...readStorage().filter((entry) => entry.id !== component.id),
  ].slice(0, GALAXY_RECENT_LIMIT);

  writeStorage(next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GALAXY_RECENT_EVENT));
  }
  return next;
}

/** Clears the recently viewed history. */
export function clearGalaxyRecentlyViewed(): void {
  writeStorage([]);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GALAXY_RECENT_EVENT));
  }
}

/** Subscribes to history changes. Returns an unsubscribe function. */
export function subscribeGalaxyRecentlyViewed(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(GALAXY_RECENT_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(GALAXY_RECENT_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}
