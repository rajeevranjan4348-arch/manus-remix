import React, { memo } from 'react';
import { cn } from '@/lib/utils';
import { GALAXY_CATEGORIES } from '../lib/galaxyCatalog';
import type { GalaxyCategoryId } from '../types';

export type GalaxyCollectionFilter = GalaxyCategoryId | 'all' | 'favorites' | 'recent';

interface GalaxyCategoryNavProps {
  active: GalaxyCollectionFilter;
  counts: Record<GalaxyCategoryId, number>;
  totalCount: number;
  favoritesCount: number;
  recentCount: number;
  onChange: (filter: GalaxyCollectionFilter) => void;
}

/**
 * Category navigation for the Galaxy UI Collection.
 *
 * A single, horizontally scrollable bar so the same control works on a phone and
 * on a desktop without duplicating the navigation.
 */
export const GalaxyCategoryNav = memo(function GalaxyCategoryNav({
  active,
  counts,
  totalCount,
  favoritesCount,
  recentCount,
  onChange,
}: GalaxyCategoryNavProps) {
  const items: Array<{ id: GalaxyCollectionFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: totalCount },
    { id: 'favorites', label: 'Favourites', count: favoritesCount },
    { id: 'recent', label: 'Recently viewed', count: recentCount },
    ...GALAXY_CATEGORIES.map((category) => ({
      id: category.id as GalaxyCollectionFilter,
      label: category.label,
      count: counts[category.id] ?? 0,
    })),
  ];

  return (
    <nav
      aria-label="Galaxy UI categories"
      className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:-mx-6 sm:px-6"
    >
      {items.map((item) => {
        const isActive = item.id === active;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
            aria-current={isActive ? 'true' : undefined}
            className={cn(
              'manus-touch-target flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-[13px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isActive
                ? 'border-transparent bg-black text-white dark:bg-white dark:text-black'
                : 'border-border/70 text-muted-foreground hover:border-border hover:text-foreground'
            )}
          >
            <span>{item.label}</span>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums',
                isActive
                  ? 'bg-white/20 text-white dark:bg-black/15 dark:text-black'
                  : 'bg-black/[0.06] text-muted-foreground dark:bg-white/[0.10]'
              )}
            >
              {item.count}
            </span>
          </button>
        );
      })}
    </nav>
  );
});
