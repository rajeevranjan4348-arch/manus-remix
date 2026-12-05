/**
 * Galaxy UI Collection — personal preferences (favorites & recently viewed).
 *
 * Persisted locally under `manus_galaxy_*` keys so the feature stays fully client-side
 * and does not touch the existing Firebase/Bl databases or schema.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';

const FAVORITES_KEY = 'manus_galaxy_favorites';
const RECENT_KEY = 'manus_galaxy_recent';
const RECENT_LIMIT = 24;

function readIdList(key: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string');
  } catch {
    return [];
  }
}

function writeIdList(key: string, ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Storage may be unavailable (private mode/quota) — preferences are best-effort.
  }
}

export interface GalaxyPrefs {
  favorites: string[];
  recent: string[];
  isFavorite: (componentId: string) => boolean;
  toggleFavorite: (componentId: string) => void;
  markViewed: (componentId: string) => void;
}

/** Favorites + recently-viewed state backed by localStorage. */
export function useGalaxyPrefs(): GalaxyPrefs {
  const [favorites, setFavorites] = useState<string[]>(() => readIdList(FAVORITES_KEY));
  const [recent, setRecent] = useState<string[]>(() => readIdList(RECENT_KEY));

  // Keep multiple tabs in sync.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === FAVORITES_KEY) setFavorites(readIdList(FAVORITES_KEY));
      if (event.key === RECENT_KEY) setRecent(readIdList(RECENT_KEY));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleFavorite = useCallback((componentId: string) => {
    setFavorites((current) => {
      const next = current.includes(componentId)
        ? current.filter((id) => id !== componentId)
        : [componentId, ...current];
      writeIdList(FAVORITES_KEY, next);
      return next;
    });
  }, []);

  const markViewed = useCallback((componentId: string) => {
    setRecent((current) => {
      const next = [componentId, ...current.filter((id) => id !== componentId)].slice(
        0,
        RECENT_LIMIT,
      );
      writeIdList(RECENT_KEY, next);
      return next;
    });
  }, []);

  const isFavorite = useCallback(
    (componentId: string) => favorites.includes(componentId),
    [favorites],
  );

  return useMemo(
    () => ({ favorites, recent, isFavorite, toggleFavorite, markViewed }),
    [favorites, recent, isFavorite, toggleFavorite, markViewed],
  );
}
