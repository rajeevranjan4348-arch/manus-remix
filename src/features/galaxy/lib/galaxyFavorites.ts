/**
 * Favourites for the Galaxy UI Collection.
 *
 * Persisted in localStorage and broadcast through a custom event so every
 * mounted surface (gallery card, detail dialog, favourites rail) stays in sync.
 */

export const GALAXY_FAVORITES_KEY = 'deku_galaxy_favorites';
export const GALAXY_FAVORITES_EVENT = 'deku_galaxy_favorites_updated';

function readStorage(): string[] {
  try {
    const raw = localStorage.getItem(GALAXY_FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is string => typeof entry === 'string');
  } catch {
    return [];
  }
}

function writeStorage(ids: string[]): void {
  try {
    localStorage.setItem(GALAXY_FAVORITES_KEY, JSON.stringify(ids));
  } catch {
    /* storage unavailable (private mode / quota) — favourites stay in-memory */
  }
}

/** Returns the ids of every favourited component, most recent first. */
export function getGalaxyFavorites(): string[] {
  return readStorage();
}

/** True when the component is favourited. */
export function isGalaxyFavorite(id: string): boolean {
  return readStorage().includes(id);
}

/**
 * Adds or removes a favourite and returns the updated list.
 * The change is broadcast so open surfaces re-render.
 */
export function toggleGalaxyFavorite(id: string): string[] {
  const current = readStorage();
  const next = current.includes(id)
    ? current.filter((entry) => entry !== id)
    : [id, ...current];
  writeStorage(next);
  broadcastGalaxyFavorites();
  return next;
}

function broadcastGalaxyFavorites(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(GALAXY_FAVORITES_EVENT));
}

/** Subscribes to favourite changes. Returns an unsubscribe function. */
export function subscribeGalaxyFavorites(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(GALAXY_FAVORITES_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(GALAXY_FAVORITES_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}
