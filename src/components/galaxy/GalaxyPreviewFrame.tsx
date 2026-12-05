/**
 * Galaxy UI Collection — sandboxed live preview frame.
 *
 * Every Galaxy component is rendered inside a fully sandboxed <iframe> via srcDoc:
 *  - `sandbox=""` (no scripts, unique origin) keeps the host app isolated while
 *    preserving 100% of the original CSS animations, hover and click behaviour
 *    (Galaxy components are pure HTML/CSS — the source repo contains no scripts).
 *  - The component markup is injected verbatim; only the host document scaffold
 *    (margin reset + centering + preview background) is added around it.
 *  - IntersectionObserver defers iframe creation until the card is near the
 *    viewport, keeping the 110-component grid cheap to render.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';

export const GALAXY_PREVIEW_BG = {
  light: '#f4f4f2',
  dark: '#171717',
} as const;

/** Wrap the original component HTML in a minimal host document for preview. */
export function buildGalaxyPreviewDoc(html: string, background: string): string {
  const reduceMotionCss =
    '@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation-play-state:paused !important;transition:none !important;}}';
  return [
    '<!doctype html><html><head><meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    '<style>',
    'html,body{margin:0;padding:0;min-height:100%;}',
    `body{display:flex;align-items:center;justify-content:center;background:${background};overflow:hidden;}`,
    reduceMotionCss,
    '</style></head><body>',
    html,
    '</body></html>',
  ].join('');
}

export interface GalaxyPreviewFrameProps {
  html: string;
  title: string;
  /** Resolved app theme — controls the neutral preview backdrop only. */
  theme: 'light' | 'dark';
  className?: string;
}

export const GalaxyPreviewFrame = React.memo(function GalaxyPreviewFrame({
  html,
  title,
  theme,
  className,
}: GalaxyPreviewFrameProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [hasEnteredView, setHasEnteredView] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setHasEnteredView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setHasEnteredView(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '360px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const srcDoc = useMemo(
    () =>
      hasEnteredView
        ? buildGalaxyPreviewDoc(html, theme === 'dark' ? GALAXY_PREVIEW_BG.dark : GALAXY_PREVIEW_BG.light)
        : '',
    [hasEnteredView, html, theme],
  );

  return (
    <div ref={containerRef} className={className}>
      {srcDoc ? (
        <iframe
          title={title}
          sandbox=""
          srcDoc={srcDoc}
          loading="lazy"
          className="h-full w-full border-0 bg-transparent"
        />
      ) : (
        <div
          aria-hidden="true"
          className="flex h-full w-full items-center justify-center rounded-xl bg-black/[0.03] dark:bg-white/[0.04]"
        >
          <div className="h-4 w-24 animate-pulse rounded-full bg-black/[0.07] dark:bg-white/[0.09]" />
        </div>
      )}
    </div>
  );
});
