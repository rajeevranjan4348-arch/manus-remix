import React, { useEffect, useState } from 'react';
import { ExternalLink, Heart, User } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { getGalaxyCategoryLabel } from '../lib/galaxyCatalog';
import { loadGalaxySource } from '../lib/galaxyPreviewDocument';
import type { GalaxyComponent, GalaxySurface } from '../types';
import { GalaxyPreviewFrame } from './GalaxyPreviewFrame';
import { GalaxySourceViewer } from './GalaxySourceViewer';

interface GalaxyDetailDialogProps {
  component: GalaxyComponent | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isFavorite: boolean;
  onToggleFavorite: (component: GalaxyComponent) => void;
}

const SURFACES: Array<{ id: GalaxySurface; label: string }> = [
  { id: 'transparent', label: 'Theme' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

/**
 * Expanded view for a single Galaxy component: a large live preview, the
 * component's metadata, and its original source with copy support.
 */
export function GalaxyDetailDialog({
  component,
  open,
  onOpenChange,
  isFavorite,
  onToggleFavorite,
}: GalaxyDetailDialogProps) {
  const [surface, setSurface] = useState<GalaxySurface>('transparent');
  const [source, setSource] = useState<string | null>(null);
  const [sourceError, setSourceError] = useState(false);

  useEffect(() => {
    if (!open || !component) {
      setSource(null);
      setSourceError(false);
      return;
    }
    let cancelled = false;
    loadGalaxySource('/galaxy/' + component.id + '.html')
      .then((text) => {
        if (!cancelled) setSource(text);
      })
      .catch(() => {
        if (!cancelled) setSourceError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, component]);

  if (!component) return null;

  const src = '/galaxy/' + component.id + '.html';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-6xl flex-col gap-4 p-4 sm:p-6">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="text-[19px] font-semibold tracking-[-0.01em] text-foreground">
            {component.name}
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <User size={14} aria-hidden="true" />
              <span>by {component.author}</span>
            </span>
            <span aria-hidden="true">&middot;</span>
            <span>{getGalaxyCategoryLabel(component.category)}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{Math.max(1, Math.round(component.bytes / 1024))} kB source</span>
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-2">
          <div className="flex min-h-0 flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="shrink-0 whitespace-nowrap text-[12px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                Live preview
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <div className="flex items-center gap-1 rounded-lg bg-black/[0.05] p-0.5 dark:bg-white/[0.08]">
                  {SURFACES.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => setSurface(entry.id)}
                      aria-pressed={surface === entry.id}
                      className={cn(
                        'rounded-md px-2 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        surface === entry.id
                          ? 'bg-background text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => onToggleFavorite(component)}
                  aria-pressed={isFavorite}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isFavorite
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Heart
                    size={14}
                    aria-hidden="true"
                    className={isFavorite ? 'fill-current' : undefined}
                  />
                  <span>{isFavorite ? 'Favourited' : 'Favourite'}</span>
                </button>
              </div>
            </div>

            <div
              data-testid="galaxy-detail-surface"
              data-surface={surface}
              className={cn(
                'relative min-h-[300px] flex-1 overflow-hidden rounded-2xl border border-border/70',
                surface === 'light' && 'bg-white',
                surface === 'dark' && 'bg-[#0B0B0B]',
                surface === 'transparent' && 'bg-[#FAFAFA] dark:bg-[#101010]'
              )}
            >
              <GalaxyPreviewFrame
                component={component}
                surface={surface}
                eager
                viewport={{ width: 560, height: 400 }}
                className="h-full w-full"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {component.tags.slice(0, 10).map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-black/[0.06] px-2.5 py-1 text-[11px] font-medium text-muted-foreground dark:bg-white/[0.10]"
                >
                  {tag}
                </span>
              ))}
            </div>

            <a
              href={src}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex w-fit items-center gap-1.5 text-[12px] font-semibold text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              <ExternalLink size={14} aria-hidden="true" />
              <span>Open original file</span>
            </a>
          </div>

          <div className="flex min-h-0 flex-col">
            <div className="mb-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Source code
            </div>
            {source ? (
              <GalaxySourceViewer source={source} className="min-h-[320px] flex-1" />
            ) : sourceError ? (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-border/70 text-[13px] text-muted-foreground">
                Source could not be loaded.
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-border/70">
                <div
                  className="h-6 w-6 animate-spin rounded-full border-2 border-border border-t-foreground"
                  role="status"
                  aria-label="Loading source"
                />
              </div>
            )}
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Component by {component.author}, curated by{' '}
          <a
            href="https://uiverse.io"
            target="_blank"
            rel="noreferrer noopener"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Uiverse.io
          </a>{' '}
          &middot; MIT licensed &middot; source used unmodified.
        </p>
      </DialogContent>
    </Dialog>
  );
}
