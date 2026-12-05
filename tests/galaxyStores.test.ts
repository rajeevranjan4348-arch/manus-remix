import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  GALAXY_FAVORITES_KEY,
  getGalaxyFavorites,
  isGalaxyFavorite,
  subscribeGalaxyFavorites,
  toggleGalaxyFavorite,
} from '../src/features/galaxy/lib/galaxyFavorites';
import {
  GALAXY_RECENT_KEY,
  GALAXY_RECENT_LIMIT,
  clearGalaxyRecentlyViewed,
  getGalaxyRecentlyViewed,
  recordGalaxyRecentlyViewed,
  subscribeGalaxyRecentlyViewed,
} from '../src/features/galaxy/lib/galaxyRecentlyViewed';

function createStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

let storage: ReturnType<typeof createStorage>;
let listeners: Array<() => void>;
let dispatched: string[];

beforeEach(() => {
  storage = createStorage();
  listeners = [];
  dispatched = [];

  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', {
    localStorage: storage,
    dispatchEvent: vi.fn((event: any) => {
      dispatched.push(event?.type);
      listeners.forEach((listener) => listener());
      return true;
    }),
    addEventListener: vi.fn((type: string, listener: () => void) => {
      if (type !== 'storage') listeners.push(listener);
    }),
    removeEventListener: vi.fn(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Galaxy favourites store', () => {
  it('starts empty', () => {
    expect(getGalaxyFavorites()).toEqual([]);
    expect(isGalaxyFavorite('buttons/a')).toBe(false);
  });

  it('adds and removes a favourite, newest first', () => {
    toggleGalaxyFavorite('buttons/a');
    toggleGalaxyFavorite('cards/b');
    expect(getGalaxyFavorites()).toEqual(['cards/b', 'buttons/a']);
    expect(isGalaxyFavorite('cards/b')).toBe(true);

    toggleGalaxyFavorite('buttons/a');
    expect(getGalaxyFavorites()).toEqual(['cards/b']);
    expect(isGalaxyFavorite('buttons/a')).toBe(false);
  });

  it('persists to localStorage under its own key', () => {
    toggleGalaxyFavorite('buttons/a');
    expect(JSON.parse(storage.getItem(GALAXY_FAVORITES_KEY)!)).toEqual(['buttons/a']);
  });

  it('ignores corrupted storage instead of throwing', () => {
    storage.setItem(GALAXY_FAVORITES_KEY, '{not json');
    expect(getGalaxyFavorites()).toEqual([]);
    storage.setItem(GALAXY_FAVORITES_KEY, JSON.stringify({ nope: true }));
    expect(getGalaxyFavorites()).toEqual([]);
  });

  it('broadcasts a change so open surfaces re-render', () => {
    const seen = vi.fn();
    const unsubscribe = subscribeGalaxyFavorites(seen);
    toggleGalaxyFavorite('buttons/a');
    expect(dispatched.length).toBeGreaterThan(0);
    unsubscribe();
  });
});

describe('Galaxy recently viewed store', () => {
  it('records a component and keeps the newest first', () => {
    recordGalaxyRecentlyViewed({ id: 'a', name: 'alpha', author: 'x' });
    recordGalaxyRecentlyViewed({ id: 'b', name: 'beta', author: 'y' });
    const entries = getGalaxyRecentlyViewed();
    expect(entries.map((entry) => entry.id)).toEqual(['b', 'a']);
    expect(entries[0].name).toBe('beta');
  });

  it('moves a re-opened component back to the front instead of duplicating it', () => {
    recordGalaxyRecentlyViewed({ id: 'a', name: 'alpha', author: 'x' });
    recordGalaxyRecentlyViewed({ id: 'b', name: 'beta', author: 'y' });
    recordGalaxyRecentlyViewed({ id: 'a', name: 'alpha', author: 'x' });
    const entries = getGalaxyRecentlyViewed();
    expect(entries.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('caps the history length', () => {
    for (let index = 0; index < GALAXY_RECENT_LIMIT + 6; index += 1) {
      recordGalaxyRecentlyViewed({ id: 'id-' + index, name: 'n' + index, author: 'a' });
    }
    expect(getGalaxyRecentlyViewed().length).toBe(GALAXY_RECENT_LIMIT);
  });

  it('persists to localStorage and can be cleared', () => {
    recordGalaxyRecentlyViewed({ id: 'a', name: 'alpha', author: 'x' });
    expect(storage.getItem(GALAXY_RECENT_KEY)).toBeTruthy();
    clearGalaxyRecentlyViewed();
    expect(getGalaxyRecentlyViewed()).toEqual([]);
  });

  it('ignores corrupted storage instead of throwing', () => {
    storage.setItem(GALAXY_RECENT_KEY, 'nope');
    expect(getGalaxyRecentlyViewed()).toEqual([]);
  });

  it('notifies subscribers when the history changes', () => {
    const unsubscribe = subscribeGalaxyRecentlyViewed(() => undefined);
    recordGalaxyRecentlyViewed({ id: 'a', name: 'alpha', author: 'x' });
    expect(dispatched.length).toBeGreaterThan(0);
    unsubscribe();
  });
});
