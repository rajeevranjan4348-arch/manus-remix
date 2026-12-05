import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Menu, Search, Sparkles, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { triggerLightHaptic } from '@/lib/touchOptimization';
import {
  buildGalaxyCollections,
  filterGalaxyComponents,
  getGalaxyCategoryLabel,
  suggestGalaxyTags,
} from './lib/galaxyCatalog';
import {
  getGalaxyFavorites,
  subscribeGalaxyFavorites,
  toggleGalaxyFavorite,
} from './lib/galaxyFavorites';
import {
  getGalaxyRecentlyViewed,
  recordGalaxyRecentlyViewed,
  subscribeGalaxyRecentlyViewed,
} from './lib/galaxyRecentlyViewed';
import { loadGalaxyManifest } from './lib/galaxyManifestLoader';
import type { GalaxyComponent, GalaxyManifest, GalaxyRecentEntry } from './types';
import {
  GalaxyCategoryNav,
  type GalaxyCollectionFilter,
} from './components/GalaxyCategoryNav';
import { GalaxyComponentCard } from './components/GalaxyComponentCard';
import { GalaxyDetailDialog } from './components/GalaxyDetailDialog';

const PAGE_SIZE = 48;

interface GalaxyCollectionPageProps {
  onOpenSidebar?: () => void;
}

/**
 * The Galaxy UI Collection — one centralised, searchable and interactive
 * gallery for every component in the Uiverse "galaxy" library.
 */
export function GalaxyCollectionPage({ onOpenSidebar }: GalaxyCollectionPageProps) {
  const navigate = useNavigate();
  const [manifest, setManifest] = useState<GalaxyManifest | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<GalaxyCollectionFilter>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [favorites, setFavorites] = useState<string[]>(() => getGalaxyFavorites());
  const [recent, setRecent] = useState<GalaxyRecentEntry[]>(() => getGalaxyRecentlyViewed());
  const [selected, setSelected] = useState<GalaxyComponent | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Load the metadata index once.
  useEffect(() => {
    let cancelled = false;
    loadGalaxyManifest()
      .then((data) => {
        if (!cancelled) setManifest(data);
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(
            error instanceof Error ? error.message : 'Could not load the Galaxy library.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep favourites / recents in sync across every surface.
  useEffect(() => subscribeGalaxyFavorites(() => setFavorites(getGalaxyFavorites())), []);
  useEffect(
    () => subscribeGalaxyRecentlyViewed(() => setRecent(getGalaxyRecentlyViewed())),
    []
  );

  const components = useMemo(() => manifest?.components ?? [], [manifest]);
  const { counts } = useMemo(() => buildGalaxyCollections(components), [components]);

  const restrictedIds = useMemo(() => {
    if (filter === 'favorites') return favorites;
    if (filter === 'recent') return recent.map((entry) => entry.id);
    return null;
  }, [filter, favorites, recent]);

  const results = useMemo(
    () =>
      filterGalaxyComponents(components, {
        query,
        category: filter === 'all' || filter === 'favorites' || filter === 'recent' ? 'all' : filter,
        restrictToIds: restrictedIds,
      }),
    [components, query, filter, restrictedIds]
  );

  const visible = useMemo(() => results.slice(0, visibleCount), [results, visibleCount]);
  const tagSuggestions = useMemo(
    () => suggestGalaxyTags(components, query, 8),
    [components, query]
  );

  // A new search or filter starts from the top of the list again.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [query, filter]);

  // Load the next page as the sentinel scrolls into view.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || visibleCount >= results.length) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((count) => Math.min(count + PAGE_SIZE, results.length));
        }
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visibleCount, results.length]);

  const handleOpen = useCallback((component: GalaxyComponent) => {
    setSelected(component);
    setDetailOpen(true);
    recordGalaxyRecentlyViewed(component);
  }, []);

  const handleToggleFavorite = useCallback((component: GalaxyComponent) => {
    triggerLightHaptic(6);
    const next = toggleGalaxyFavorite(component.id);
    setFavorites(next);
    toast.success(
      next.includes(component.id)
        ? 'Added to favourites'
        : 'Removed from favourites'
    );
  }, []);

  const handleFilterChange = useCallback((next: GalaxyCollectionFilter) => {
    triggerLightHaptic(4);
    setFilter(next);
  }, []);

  const isEmpty = manifest !== null && results.length === 0;
  const activeCategoryId =
    filter !== 'all' && filter !== 'favorites' && filter !== 'recent' ? filter : null;

  return (
    <div
      data-testid="galaxy-page"
      className="flex h-full w-full flex-col overflow-hidden bg-[#FFFFFF] text-[#111111] dark:bg-[#0D0D0D] dark:text-[#F5F5F5]"
    >
      <header className="shrink-0 border-b border-[#E6E6E6] bg-[#FFFFFF]/90 backdrop-blur-md dark:border-white/[0.08] dark:bg-[#141414]/90">
        <div className="mx-auto flex max-w-[1600px] items-center gap-2.5 px-4 py-3.5 sm:px-6">
          {onOpenSidebar && (
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label="Open navigation"
              className="manus-touch-target flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full border border-[#E0E0E0] bg-[#F5F5F5] text-[#111111] transition-all hover:bg-[#EAEAEA] active:scale-95 dark:border-white/[0.10] dark:bg-[#202020] dark:text-white dark:hover:bg-[#2A2A2A]"
            >
              <Menu size={18} />
            </button>
          )}
          <button
            type="button"
            data-testid="galaxy-back-btn"
            onClick={() => navigate('/')}
            aria-label="Back to chat"
            className="manus-touch-target flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full border border-[#E0E0E0] bg-[#F5F5F5] text-[#111111] transition-all hover:bg-[#EAEAEA] active:scale-95 dark:border-white/[0.10] dark:bg-[#202020] dark:text-white dark:hover:bg-[#2A2A2A]"
          >
            <ArrowLeft size={18} />
          </button>

          <div className="flex w-9 shrink-0 items-center justify-center rounded-2xl bg-[#111111] text-white shadow-sm dark:bg-white/[0.10] dark:ring-1 dark:ring-white/10">
            <Sparkles size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold tracking-tight sm:text-xl">
              Galaxy UI Collection
            </h1>
            <p className="truncate text-xs text-[#666666] dark:text-[#9AA0A6]">
              {manifest
                ? manifest.total.toLocaleString() + ' components from Uiverse.io'
                : 'Loading component library'}
            </p>
          </div>
        </div>

        <div className="mx-auto max-w-[1600px] px-4 pb-3 sm:px-6">
          <div className="relative">
            <Search
              size={18}
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8A8A8A]"
            />
            <input
              type="search"
              data-testid="galaxy-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search components, authors or tags"
              aria-label="Search Galaxy components"
              className="h-11 w-full rounded-2xl border border-[#E0E0E0] bg-[#F5F5F5] pl-11 pr-10 text-[14px] text-[#111111] outline-none transition-colors placeholder:text-[#8A8A8A] focus:border-[#111111] focus:bg-[#FFFFFF] dark:border-white/[0.10] dark:bg-[#1A1A1A] dark:text-white dark:focus:border-white/40 dark:focus:bg-[#202020]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-[#8A8A8A] transition-colors hover:bg-black/[0.08] hover:text-[#111111] dark:hover:bg-white/[0.12] dark:hover:text-white"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {tagSuggestions.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {tagSuggestions.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setQuery(tag)}
                  className="rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-[#555555] transition-colors hover:bg-black/[0.10] dark:bg-white/[0.08] dark:text-[#B5B5B5] dark:hover:bg-white/[0.14]"
                >
                  {tag}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      <div className="shrink-0 border-b border-[#E6E6E6] bg-[#FFFFFF]/80 backdrop-blur-md dark:border-white/[0.08] dark:bg-[#101010]/80">
        <div className="mx-auto max-w-[1600px] px-4 py-2.5 sm:px-6">
          <GalaxyCategoryNav
            active={filter}
            counts={counts}
            totalCount={components.length}
            favoritesCount={favorites.length}
            recentCount={recent.length}
            onChange={handleFilterChange}
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
        <div className="mx-auto max-w-[1600px]">
          {loadError ? (
            <div className="flex flex-col items-center justify-center gap-2 py-24 text-center">
              <p className="text-[15px] font-semibold">Galaxy library unavailable</p>
              <p className="max-w-md text-[13px] text-[#666666] dark:text-[#9AA0A6]">
                {loadError}
              </p>
            </div>
          ) : manifest === null ? (
            <div
              className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
              aria-hidden="true"
            >
              {Array.from({ length: 10 }).map((_item, index) => (
                <div
                  key={index}
                  className="h-[248px] animate-pulse rounded-2xl bg-black/[0.04] dark:bg-white/[0.05]"
                />
              ))}
            </div>
          ) : isEmpty ? (
            <div
              data-testid="galaxy-empty"
              className="flex flex-col items-center justify-center gap-2 py-24 text-center"
            >
              <p className="text-[15px] font-semibold">No components found</p>
              <p className="max-w-md text-[13px] text-[#666666] dark:text-[#9AA0A6]">
                {activeCategoryId
                  ? 'Nothing matches this search in ' +
                    getGalaxyCategoryLabel(activeCategoryId) +
                    '. Try a different term or category.'
                  : 'Try a different search term, category or filter.'}
              </p>
            </div>
          ) : (
            <>
              <p
                data-testid="galaxy-results-count"
                className="mb-3 text-[12px] font-medium text-[#666666] dark:text-[#9AA0A6]"
              >
                {results.length.toLocaleString()} component{results.length === 1 ? '' : 's'}
                {query ? ' matching “' + query + '”' : ''}
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                {visible.map((component) => (
                  <GalaxyComponentCard
                    key={component.id}
                    component={component}
                    isFavorite={favorites.includes(component.id)}
                    onOpen={handleOpen}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))}
              </div>
              {visibleCount < results.length && (
                <div
                  ref={sentinelRef}
                  className="flex items-center justify-center py-8"
                  aria-hidden="true"
                >
                  <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#E0E0E0] border-t-[#111111] dark:border-white/[0.12] dark:border-t-white" />
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <GalaxyDetailDialog
        component={selected}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        isFavorite={selected ? favorites.includes(selected.id) : false}
        onToggleFavorite={handleToggleFavorite}
      />
    </div>
  );
}
