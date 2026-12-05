import React, { memo } from 'react';
import { Expand, Heart } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getGalaxyCategoryLabel } from '../lib/galaxyCatalog';
import type { GalaxyComponent } from '../types';
import { GalaxyPreviewFrame } from './GalaxyPreviewFrame';

interface GalaxyComponentCardProps {
  component: GalaxyComponent;
  isFavorite: boolean;
  onOpen: (component: GalaxyComponent) => void;
  onToggleFavorite: (component: GalaxyComponent) => void;
}

/**
 * A single tile in the Galaxy gallery: a live, interactive preview of the
 * original component plus its metadata.
 *
 * The preview surface is deliberately left interactive so the component's own
 * hover and press states play exactly as the designer intended — an overlay
 * would swallow those pointer events. The expanded view is reached through the
 * explicit controls in the footer.
 */
export const GalaxyComponentCard = memo(function GalaxyComponentCard({
  component,
  isFavorite,
  onOpen,
  onToggleFavorite,
}: GalaxyComponentCardProps) {
  return (
    <article
      data-galaxy-card={component.id}
      className="group flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-border hover:shadow-[0_18px_40px_-24px_rgba(0,0,0,0.45)] dark:hover:shadow-[0_18px_40px_-24px_rgba(0,0,0,0.9)]"
    >
      <div className="relative w-full border-b border-border/60">
        <GalaxyPreviewFrame
          component={component}
          className="h-[190px] w-full bg-[#FAFAFA] dark:bg-[#101010]"
        />
        <span
          className="pointer-events-none absolute bottom-2 left-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-white opacity-0 transition-opacity duration-200 group-hover:opacity-100"
          aria-hidden="true"
        >
          Hover to interact
        </span>
      </div>

      <div className="flex items-start gap-1.5 px-3 pb-3 pt-2.5">
        <button
          type="button"
          onClick={() => onOpen(component)}
          className="manus-touch-target min-w-0 flex-1 cursor-pointer rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="block truncate text-[14px] font-semibold leading-tight text-foreground">
            {component.name}
          </span>
          <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">
            {component.author} &middot; {getGalaxyCategoryLabel(component.category)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpen(component)}
          aria-label={'Expand ' + component.name}
          className="manus-touch-target shrink-0 rounded-full p-1.5 text-muted-foreground/70 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Expand size={18} aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onToggleFavorite(component)}
          aria-pressed={isFavorite}
          aria-label={
            isFavorite
              ? 'Remove ' + component.name + ' from favourites'
              : 'Add ' + component.name + ' to favourites'
          }
          className={cn(
            'manus-touch-target shrink-0 rounded-full p-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            isFavorite ? 'text-foreground' : 'text-muted-foreground/60 hover:text-foreground'
          )}
        >
          <Heart
            size={18}
            aria-hidden="true"
            className={isFavorite ? 'fill-current' : undefined}
          />
        </button>
      </div>
    </article>
  );
});
