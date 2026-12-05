import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme } from '@/context/ThemeContext';
import { buildGalaxyPreviewDocument, loadGalaxySource } from '../lib/galaxyPreviewDocument';
import type { GalaxyComponent, GalaxySurface } from '../types';

/**
 * Renders one Galaxy component in a sandboxed iframe.
 *
 * The component's original HTML + CSS are injected verbatim into the frame, so
 * colours, gradients, shadows, animations and hover/press states are exactly
 * what the designer shipped. The frame is fully sandboxed (`sandbox=""`) — the
 * library contains no scripts, so nothing can run inside it and it cannot
 * reach the surrounding application.
 *
 * The frame renders at a fixed virtual viewport and is scaled to fit its
 * container, which keeps every component fully visible at its natural size.
 */

const DEFAULT_VIEWPORT = { width: 560, height: 320 };

interface GalaxyPreviewFrameProps {
  component: GalaxyComponent;
  /** Background painted behind the component inside the frame. */
  surface?: GalaxySurface;
  /** Render immediately instead of waiting for the frame to scroll into view. */
  eager?: boolean;
  /** Virtual viewport the component is laid out in before it is scaled down. */
  viewport?: { width: number; height: number };
  className?: string;
}

export const GalaxyPreviewFrame = React.memo(function GalaxyPreviewFrame({
  component,
  surface = 'transparent',
  eager = false,
  viewport = DEFAULT_VIEWPORT,
  className,
}: GalaxyPreviewFrameProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(eager);
  const [previewDocument, setPreviewDocument] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [scale, setScale] = useState(1);

  const src = '/galaxy/' + component.id + '.html';

  // Only fetch + render the component once the frame is close to the viewport.
  useEffect(() => {
    if (inView) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '300px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView]);

  // Load the original source and turn it into a standalone document.
  useEffect(() => {
    if (!inView) return;
    let cancelled = false;
    setFailed(false);
    loadGalaxySource(src)
      .then((source) => {
        if (cancelled) return;
        setPreviewDocument(
          buildGalaxyPreviewDocument(source, {
            roots: component.roots,
            surface,
            styleMode: component.styleMode,
            dark: isDark,
          })
        );
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [inView, src, component.roots, surface, component.styleMode, isDark]);

  // Scale the fixed virtual viewport down to whatever space the card has.
  const measure = useCallback(() => {
    const node = containerRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const next = Math.min(
      1,
      rect.width / viewport.width,
      rect.height / viewport.height
    );
    setScale((previous) => (Math.abs(previous - next) < 0.005 ? previous : next));
  }, [viewport.width, viewport.height]);

  useEffect(() => {
    measure();
    const node = containerRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(node);
    return () => observer.disconnect();
  }, [measure]);

  const frameTitle = component.name + ' by ' + component.author;

  return (
    <div ref={containerRef} className={cn('relative overflow-hidden', className)}>
      {previewDocument ? (
        <div
          className="absolute left-1/2 top-1/2 origin-center"
          style={{
            width: viewport.width,
            height: viewport.height,
            transform: 'translate(-50%, -50%) scale(' + scale + ')',
          }}
        >
          <iframe
            title={frameTitle}
            srcDoc={previewDocument}
            sandbox=""
            loading="lazy"
            scrolling="no"
            className="h-full w-full border-0 bg-transparent"
          />
        </div>
      ) : failed ? (
        <div
          className="flex h-full w-full flex-col items-center justify-center gap-2 text-muted-foreground"
          role="status"
        >
          <AlertTriangle size={20} aria-hidden="true" />
          <span className="text-[12px] font-medium">Preview unavailable</span>
        </div>
      ) : (
        <div
          className="h-full w-full animate-pulse bg-black/[0.04] dark:bg-white/[0.05]"
          aria-hidden="true"
        />
      )}
    </div>
  );
});
