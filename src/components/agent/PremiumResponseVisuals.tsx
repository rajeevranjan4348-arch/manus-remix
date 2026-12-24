import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  ImageOff,
  Maximize2,
  RotateCcw,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  canonicalImageKey,
  detectVisualSubjectQuery,
  fetchVisualAnswerImages,
  normalizeSubjectKey,
  resolveVerifiedImageSource,
  type VisualAnswerImage,
} from '@/lib/visualAnswerEngine';

export type VisualStatusVariant =
  | 'confirmed'
  | 'unconfirmed'
  | 'latest'
  | 'important'
  | 'unknown';

export interface ParsedStatusBadge {
  variant: VisualStatusVariant;
  emoji: string;
  label: string;
}

const STATUS_EMOJI_MAP: Record<string, { variant: VisualStatusVariant; defaultLabel: string }> = {
  '🟢': { variant: 'confirmed', defaultLabel: 'CONFIRMED' },
  '🟡': { variant: 'unconfirmed', defaultLabel: 'UNCONFIRMED' },
  '🔵': { variant: 'latest', defaultLabel: 'LATEST' },
  '🔴': { variant: 'important', defaultLabel: 'IMPORTANT' },
  '⚪': { variant: 'unknown', defaultLabel: 'UNKNOWN' },
};

const STATUS_DOT_STYLES: Record<VisualStatusVariant, string> = {
  confirmed: 'bg-[#16A34A]',
  unconfirmed: 'bg-[#CA8A04]',
  latest: 'bg-[#2563EB]',
  important: 'bg-[#DC2626]',
  unknown: 'bg-[#9CA3AF]',
};

/**
 * Validates that an image URL uses a safe web or data:image protocol (blocks javascript:, vbscript:, etc.).
 */
export function isSafeEditorialImageUrl(rawUrl: string): boolean {
  const url = String(rawUrl || '').trim();
  if (!url) return false;
  if (/^data:image\/(?:png|jpe?g|webp|gif|bmp|avif);base64,/i.test(url)) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Parses a dedicated status badge line (e.g. "🟢 CONFIRMED · 🔵 LATEST" or
 * "🟢 Officially announced | 🔵 In production") into structured badge items.
 * Returns null if the line is regular prose rather than a status badge row.
 */
export function parseStatusBadgesFromLine(rawText: string): ParsedStatusBadge[] | null {
  const text = String(rawText || '').trim();
  if (!text || text.length > 160) return null;

  const badgeRegex = /(🟢|🟡|🔵|🔴|⚪)\s*([^🟢🟡🔵🔴⚪|·•\n]{1,42})/gu;
  const badges: ParsedStatusBadge[] = [];
  let consumedLength = 0;

  let match: RegExpExecArray | null;
  while ((match = badgeRegex.exec(text)) !== null) {
    const emoji = match[1];
    const meta = STATUS_EMOJI_MAP[emoji];
    if (!meta) continue;
    const rawLabel = match[2]
      .replace(/^[\s\-–—:|·•[\]()]+|[\s\-–—:|·•[\]()]+$/g, '')
      .trim();
    if (!rawLabel) continue;
    // Reject long sentence fragments after a status emoji so regular bullet prose isn't swallowed
    if (rawLabel.split(/\s+/).length > 5 || /[.!?]$/.test(rawLabel)) {
      return null;
    }
    badges.push({
      variant: meta.variant,
      emoji,
      label: rawLabel,
    });
    consumedLength += match[0].length;
  }

  if (badges.length === 0) return null;

  // Ensure the remainder of the line only contains separators / punctuation / whitespace
  const stripped = text
    .replace(badgeRegex, '')
    .replace(/[\s|·•,/[\]()\-–—`*_]+/g, '');
  if (stripped.length > 0 || consumedLength === 0) {
    return null;
  }

  return badges;
}

export function StatusBadgeRow({
  badges,
  className,
}: {
  badges: ParsedStatusBadge[];
  className?: string;
}) {
  if (!badges || badges.length === 0) return null;

  return (
    <div
      data-testid="premium-status-badges"
      className={cn('flex flex-wrap items-center gap-1.5 mb-2.5 not-prose', className)}
      role="group"
      aria-label="Status indicators"
    >
      {badges.map((badge, idx) => (
        <span
          key={`${badge.variant}-${badge.label}-${idx}`}
          data-status-variant={badge.variant}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold tracking-wide bg-[#F2F2F2] dark:bg-[#1A1A1A] text-[#171717] dark:text-[#EDEDED] border border-[#E2E2E2] dark:border-[#2E2E2E] select-none leading-none"
        >
          <span
            aria-hidden="true"
            className={cn('w-1.5 h-1.5 rounded-full shrink-0', STATUS_DOT_STYLES[badge.variant])}
          />
          <span>{badge.label}</span>
        </span>
      ))}
    </div>
  );
}

export interface EditorialMosaicItem {
  id: string;
  url: string;
  thumbnailUrl?: string;
  title?: string;
  caption?: string;
  sourceUrl?: string;
  sourceName?: string;
  sourceVerified?: boolean;
  relevanceScore?: number;
  subject?: string;
  width?: number;
  height?: number;
}

/**
 * Resolves verified source attribution for a single image tile.
 * Returns null if attribution cannot be verified (never fabricates or defaults to Wikipedia).
 */
export function getVerifiedTileSource(
  item: Pick<EditorialMosaicItem, 'sourceUrl' | 'sourceName' | 'sourceVerified'>
): { sourceName: string; sourceUrl: string } | null {
  if (item.sourceVerified === false) return null;
  const resolved = resolveVerifiedImageSource(item.sourceUrl, item.sourceName);
  if (!resolved.sourceVerified || !resolved.sourceName || !resolved.sourceUrl) {
    return null;
  }
  return {
    sourceName: resolved.sourceName,
    sourceUrl: resolved.sourceUrl,
  };
}

/**
 * Selects a clean, deduplicated, coherent set of images for rendering.
 * Prevents duplicate thumbnails and mismatched side-by-side combinations
 * (different subjects in non-comparison mode or extreme aspect ratio clashes).
 */
export function selectCoherentMosaicImages(
  images: EditorialMosaicItem[],
  options?: { isComparison?: boolean; maxImages?: number }
): EditorialMosaicItem[] {
  const maxImages = Math.min(3, Math.max(1, options?.maxImages ?? 3));
  const isComparison = Boolean(options?.isComparison);
  const seenKeys = new Set<string>();
  const valid: EditorialMosaicItem[] = [];

  for (const img of images) {
    if (!img) continue;
    const src = img.thumbnailUrl || img.url;
    if (!isSafeEditorialImageUrl(src)) continue;
    const key = canonicalImageKey(img.url || src);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    valid.push(img);
  }

  if (valid.length <= 1) return valid;

  const primary = valid[0];
  const primarySubjectKey = normalizeSubjectKey(primary.subject || primary.title || '');
  const primaryRatio =
    primary.width && primary.height && primary.height > 0
      ? primary.width / primary.height
      : null;

  const coherent: EditorialMosaicItem[] = [primary];

  for (let i = 1; i < valid.length && coherent.length < maxImages; i++) {
    const candidate = valid[i];

    // Prevent mixing unrelated subjects side-by-side in single-entity mode
    if (!isComparison) {
      if (typeof candidate.relevanceScore === 'number' && candidate.relevanceScore < 72) {
        continue;
      }
      if (primarySubjectKey && candidate.subject) {
        const candidateSubjectKey = normalizeSubjectKey(candidate.subject);
        if (candidateSubjectKey && candidateSubjectKey !== primarySubjectKey) {
          continue;
        }
      }
      // Reject secondary image if its title prepends a different person's given name before the primary subject
      const candidateTitleKey = normalizeSubjectKey(candidate.title || '');
      if (
        primarySubjectKey &&
        primarySubjectKey.split(/\s+/).length >= 2 &&
        candidateTitleKey &&
        candidateTitleKey !== primarySubjectKey &&
        candidateTitleKey.includes(primarySubjectKey)
      ) {
        const prefix = candidateTitleKey.slice(0, candidateTitleKey.indexOf(primarySubjectKey)).trim();
        if (
          prefix &&
          !/^(?:prime|minister|pm|president|dr|shri|sir|mr|mrs|ms|official|portrait|photo|photograph|picture|image|file|the|indian|of|\s)+$/i.test(
            prefix
          )
        ) {
          continue;
        }
      }
    }

    // Prevent extreme orientation/aspect clashes side-by-side when dimensions are known
    if (
      primaryRatio !== null &&
      candidate.width &&
      candidate.height &&
      candidate.height > 0
    ) {
      const candidateRatio = candidate.width / candidate.height;
      const aspectSpread = Math.max(primaryRatio / candidateRatio, candidateRatio / primaryRatio);
      if (aspectSpread > 2.15) {
        continue;
      }
    }

    coherent.push(candidate);
  }

  return coherent;
}

export function EditorialImageMosaic({
  images,
  subjectLabel,
  isComparison = false,
  isPortraitSubject = false,
  className,
}: {
  images: EditorialMosaicItem[];
  subjectLabel?: string;
  isComparison?: boolean;
  isPortraitSubject?: boolean;
  className?: string;
}) {
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});
  const [loadedIds, setLoadedIds] = useState<Record<string, boolean>>({});
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const validImages = useMemo(
    () =>
      selectCoherentMosaicImages(
        images.filter((img) => img && !failedIds[img.id]),
        { isComparison, maxImages: 3 }
      ),
    [images, failedIds, isComparison]
  );

  const handleImageError = useCallback((id: string) => {
    setFailedIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  }, []);

  const handleImageLoad = useCallback((id: string) => {
    setLoadedIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('manus_visual_image_loaded', { detail: { id } }));
    }
  }, []);

  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight' && validImages.length > 1) {
        setLightboxIndex((prev) => (prev === null ? null : (prev + 1) % validImages.length));
      } else if (e.key === 'ArrowLeft' && validImages.length > 1) {
        setLightboxIndex((prev) =>
          prev === null ? null : (prev - 1 + validImages.length) % validImages.length
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIndex, validImages.length]);

  useEffect(() => {
    if (lightboxIndex !== null && lightboxIndex >= validImages.length) {
      setLightboxIndex(validImages.length > 0 ? 0 : null);
    }
  }, [lightboxIndex, validImages.length]);

  if (validImages.length === 0) return null;

  const displayImages = validImages.slice(0, 3);
  const extraCount = Math.max(0, validImages.length - 3);
  const activeLightbox =
    lightboxIndex !== null && validImages[lightboxIndex] ? validImages[lightboxIndex] : null;
  const activeLightboxSource = activeLightbox ? getVerifiedTileSource(activeLightbox) : null;
  const singleImageSource =
    displayImages.length === 1 ? getVerifiedTileSource(displayImages[0]) : null;
  const objectPositionClass = isPortraitSubject ? 'object-top' : 'object-center';

  const renderTileSourceBadge = (img: EditorialMosaicItem) => {
    const verified = getVerifiedTileSource(img);
    const tileLabel =
      isComparison && img.subject
        ? `${img.subject}${verified ? ` · ${verified.sourceName}` : ''}`
        : verified?.sourceName || null;
    if (!tileLabel) return null;
    if (verified?.sourceUrl) {
      return (
        <a
          href={verified.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="editorial-tile-source"
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-2 left-2 z-10 max-w-[82%] truncate inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/65 hover:bg-black/80 text-white/95 font-mono text-[10px] leading-tight transition-colors"
        >
          <span className="truncate">{tileLabel}</span>
          <ExternalLink size={12} className="shrink-0 opacity-85" />
        </a>
      );
    }
    return (
      <span
        data-testid="editorial-tile-source"
        className="absolute bottom-2 left-2 max-w-[82%] truncate px-1.5 py-0.5 rounded bg-black/65 text-white/95 font-mono text-[10px] leading-tight pointer-events-none"
      >
        {tileLabel}
      </span>
    );
  };

  return (
    <div
      data-testid="editorial-image-mosaic"
      className={cn('my-3.5 not-prose w-full min-w-0', className)}
    >
      {displayImages.length >= 3 ? (
        /* 3-Tile Magazine Bento Collage (1 tall hero left + 2 stacked right) */
        <div className="grid grid-cols-12 gap-1.5 sm:gap-2 rounded-2xl overflow-hidden border border-[#E5E5E5] dark:border-[#262626] bg-[#F5F5F5] dark:bg-[#111111]">
          <div className="group relative col-span-12 sm:col-span-7 h-[200px] sm:h-[256px] overflow-hidden bg-[#ECECEC] dark:bg-[#171717]">
            <button
              type="button"
              onClick={() => setLightboxIndex(0)}
              className="block w-full h-full focus:outline-none cursor-pointer"
              aria-label={`View image: ${displayImages[0].title || subjectLabel || 'Visual reference'}`}
            >
              {!loadedIds[displayImages[0].id] && (
                <div
                  aria-hidden="true"
                  className="absolute inset-0 animate-pulse bg-[#E8E8E8] dark:bg-[#1C1C1C]"
                />
              )}
              <img
                src={displayImages[0].thumbnailUrl || displayImages[0].url}
                alt={displayImages[0].title || subjectLabel || 'Visual reference'}
                loading="lazy"
                decoding="async"
                onLoad={() => handleImageLoad(displayImages[0].id)}
                onError={() => handleImageError(displayImages[0].id)}
                className={cn(
                  'w-full h-full object-cover transition-all duration-300 group-hover:scale-[1.03]',
                  objectPositionClass,
                  loadedIds[displayImages[0].id] ? 'opacity-100' : 'opacity-0'
                )}
              />
              <span className="absolute bottom-2 right-2 p-1.5 rounded-full bg-black/55 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                <Maximize2 size={12} />
              </span>
            </button>
            {renderTileSourceBadge(displayImages[0])}
          </div>

          <div className="col-span-12 sm:col-span-5 flex flex-col gap-1.5 sm:gap-2 h-[200px] sm:h-[256px]">
            {[displayImages[1], displayImages[2]].map((img, subIdx) => {
              const realIdx = subIdx + 1;
              return (
                <div
                  key={img.id}
                  className="group relative flex-1 min-h-0 overflow-hidden bg-[#ECECEC] dark:bg-[#171717]"
                >
                  <button
                    type="button"
                    onClick={() => setLightboxIndex(realIdx)}
                    className="block w-full h-full focus:outline-none cursor-pointer"
                    aria-label={`View image: ${img.title || subjectLabel || 'Visual reference'}`}
                  >
                    {!loadedIds[img.id] && (
                      <div
                        aria-hidden="true"
                        className="absolute inset-0 animate-pulse bg-[#E8E8E8] dark:bg-[#1C1C1C]"
                      />
                    )}
                    <img
                      src={img.thumbnailUrl || img.url}
                      alt={img.title || subjectLabel || 'Visual reference'}
                      loading="lazy"
                      decoding="async"
                      onLoad={() => handleImageLoad(img.id)}
                      onError={() => handleImageError(img.id)}
                      className={cn(
                        'w-full h-full object-cover transition-all duration-300 group-hover:scale-[1.03]',
                        objectPositionClass,
                        loadedIds[img.id] ? 'opacity-100' : 'opacity-0'
                      )}
                    />
                    {subIdx === 1 && extraCount > 0 && (
                      <span className="absolute inset-0 bg-black/45 flex items-center justify-center text-white text-sm font-semibold">
                        +{extraCount}
                      </span>
                    )}
                  </button>
                  {renderTileSourceBadge(img)}
                </div>
              );
            })}
          </div>
        </div>
      ) : displayImages.length === 2 ? (
        /* 2-Up Editorial Pair with identical consistent aspect ratios */
        <div className="grid grid-cols-2 gap-1.5 sm:gap-2 rounded-2xl overflow-hidden border border-[#E5E5E5] dark:border-[#262626] bg-[#F5F5F5] dark:bg-[#111111]">
          {displayImages.map((img, idx) => (
            <div
              key={img.id}
              className="group relative aspect-[4/3] w-full overflow-hidden bg-[#ECECEC] dark:bg-[#171717]"
            >
              <button
                type="button"
                onClick={() => setLightboxIndex(idx)}
                className="block w-full h-full focus:outline-none cursor-pointer"
                aria-label={`View image: ${img.title || subjectLabel || 'Visual reference'}`}
              >
                {!loadedIds[img.id] && (
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 animate-pulse bg-[#E8E8E8] dark:bg-[#1C1C1C]"
                  />
                )}
                <img
                  src={img.thumbnailUrl || img.url}
                  alt={img.title || subjectLabel || 'Visual reference'}
                  loading="lazy"
                  decoding="async"
                  onLoad={() => handleImageLoad(img.id)}
                  onError={() => handleImageError(img.id)}
                  className={cn(
                    'w-full h-full object-cover transition-all duration-300 group-hover:scale-[1.03]',
                    objectPositionClass,
                    loadedIds[img.id] ? 'opacity-100' : 'opacity-0'
                  )}
                />
              </button>
              {renderTileSourceBadge(img)}
            </div>
          ))}
        </div>
      ) : (
        /* Single Framed Editorial Visual with consistent aspect ratio */
        <button
          type="button"
          onClick={() => setLightboxIndex(0)}
          className="group relative block w-full max-w-md aspect-[16/10] overflow-hidden rounded-2xl border border-[#E5E5E5] dark:border-[#262626] bg-[#F5F5F5] dark:bg-[#111111] focus:outline-none cursor-pointer"
          aria-label={`View image: ${displayImages[0].title || subjectLabel || 'Visual reference'}`}
        >
          {!loadedIds[displayImages[0].id] && (
            <div
              aria-hidden="true"
              className="absolute inset-0 animate-pulse bg-[#E8E8E8] dark:bg-[#1C1C1C]"
            />
          )}
          <img
            src={displayImages[0].thumbnailUrl || displayImages[0].url}
            alt={displayImages[0].title || subjectLabel || 'Visual reference'}
            loading="lazy"
            decoding="async"
            onLoad={() => handleImageLoad(displayImages[0].id)}
            onError={() => handleImageError(displayImages[0].id)}
            className={cn(
              'w-full h-full object-cover transition-all duration-300 group-hover:scale-[1.02]',
              objectPositionClass,
              loadedIds[displayImages[0].id] ? 'opacity-100' : 'opacity-0'
            )}
          />
          <span className="absolute bottom-2.5 right-2.5 p-1.5 rounded-full bg-black/55 text-white opacity-0 group-hover:opacity-100 transition-opacity">
            <Maximize2 size={14} />
          </span>
        </button>
      )}

      {/* Subtle caption + verified individual source attribution (hidden if unverified) */}
      {(subjectLabel || singleImageSource) && (
        <div className="mt-1.5 flex items-center justify-between gap-2 px-0.5 text-[11px] text-[#666666] dark:text-[#999999]">
          <span className="truncate">
            {subjectLabel ? `Visual reference · ${subjectLabel}` : displayImages[0]?.title}
          </span>
          {singleImageSource && (
            <a
              href={singleImageSource.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="editorial-single-source"
              className="shrink-0 inline-flex items-center gap-1 font-mono text-[10px] opacity-80 hover:opacity-100 hover:underline underline-offset-2"
            >
              <span>{singleImageSource.sourceName}</span>
              <ExternalLink size={12} />
            </a>
          )}
        </div>
      )}

      {/* Lightbox Modal */}
      {activeLightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setLightboxIndex(null)}
          className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl w-full flex flex-col items-center gap-3"
          >
            <button
              type="button"
              onClick={() => setLightboxIndex(null)}
              aria-label="Close preview"
              className="absolute -top-11 right-0 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>

            <div className="relative w-full flex items-center justify-center">
              {validImages.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIndex((prev) =>
                      prev === null ? 0 : (prev - 1 + validImages.length) % validImages.length
                    )
                  }
                  aria-label="Previous image"
                  className="absolute left-2 z-10 p-2 rounded-full bg-black/60 hover:bg-black/80 text-white transition-colors cursor-pointer"
                >
                  <ChevronLeft size={18} />
                </button>
              )}

              {(() => {
                const safeLightboxSrc = isSafeEditorialImageUrl(activeLightbox.url)
                  ? activeLightbox.url
                  : isSafeEditorialImageUrl(activeLightbox.thumbnailUrl)
                    ? activeLightbox.thumbnailUrl
                    : undefined;
                if (!safeLightboxSrc) return null;
                return (
                  <img
                    src={safeLightboxSrc}
                    alt={activeLightbox.title || subjectLabel || 'Preview'}
                    className="max-h-[75vh] max-w-full rounded-2xl object-contain border border-white/15 bg-black/40"
                  />
                );
              })()}

              {validImages.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIndex((prev) =>
                      prev === null ? 0 : (prev + 1) % validImages.length
                    )
                  }
                  aria-label="Next image"
                  className="absolute right-2 z-10 p-2 rounded-full bg-black/60 hover:bg-black/80 text-white transition-colors cursor-pointer"
                >
                  <ChevronRight size={18} />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 w-full max-w-xl px-3 py-2 rounded-xl bg-white/10 text-white text-xs">
              <span className="truncate font-medium">
                {activeLightbox.title || subjectLabel || 'Visual reference'}
              </span>
              {activeLightboxSource && (
                <a
                  href={activeLightboxSource.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 shrink-0 text-white/85 hover:text-white underline underline-offset-2"
                >
                  <span>{activeLightboxSource.sourceName}</span>
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Automatically fetches verified contextual editorial visuals for verified visual-worthy queries
 * (anime/entertainment, tech products, notable people, characters with verified identity/franchise,
 * landmarks) without ever displaying irrelevant posters, ambiguous characters, or empty containers.
 */
export const AssistantEditorialVisuals = React.memo(function AssistantEditorialVisuals({
  userPrompt,
  assistantContent,
  isStreaming,
}: {
  userPrompt: string;
  assistantContent: string;
  isStreaming?: boolean;
}) {
  const [images, setImages] = useState<VisualAnswerImage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [hasFetched, setHasFetched] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const hasEmbeddedMarkdownImage = useMemo(
    () => /!\[[^\]]*\]\([^)]+\)/.test(assistantContent || ''),
    [assistantContent]
  );

  const detection = useMemo(() => {
    if (hasEmbeddedMarkdownImage) return null;
    if (!userPrompt || userPrompt.trim().length < 3) return null;
    if (!assistantContent || assistantContent.trim().length < 20) return null;
    const detected = detectVisualSubjectQuery(userPrompt, assistantContent);
    if (!detected.shouldDisplayImages || detected.needsClarification) return null;
    return detected;
  }, [userPrompt, assistantContent, hasEmbeddedMarkdownImage]);

  useEffect(() => {
    if (!detection || isStreaming) {
      setImages([]);
      setIsLoading(false);
      setFetchError(null);
      setHasFetched(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setImages([]);
    setIsLoading(true);
    setFetchError(null);
    setHasFetched(false);

    fetchVisualAnswerImages(detection, {
      maxImages: 3,
      signal: controller.signal,
    })
      .then((fetched) => {
        if (!cancelled) {
          setImages(Array.isArray(fetched) ? fetched : []);
          setIsLoading(false);
          setHasFetched(true);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setImages([]);
          setIsLoading(false);
          setHasFetched(true);
          setFetchError(err instanceof Error ? err.message : 'Unable to load images right now.');
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [detection, isStreaming, retryCount]);

  if (!detection) return null;

  const subjectLabel =
    detection.entityProfile?.displayName ||
    detection.canonicalEntity ||
    detection.primarySubject;

  // Show a responsive loading skeleton grid when the user explicitly asked for images
  if (isLoading && detection.explicitPhotoRequest) {
    return (
      <div
        data-testid="editorial-visuals-loading"
        aria-label={`Loading images for ${subjectLabel || 'query'}`}
        className="my-3.5 not-prose w-full"
      >
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-2xl overflow-hidden">
          {[0, 1, 2].map((tile) => (
            <div
              key={tile}
              className="aspect-[4/3] w-full rounded-xl border border-[#E5E5E5] dark:border-[#262626] bg-[#F2F2F2] dark:bg-[#141414] animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  // For explicit image-search requests, show an honest empty/error card with Retry instead of silent failure
  if (images.length === 0) {
    if (detection.explicitPhotoRequest && hasFetched) {
      return (
        <div
          data-testid="editorial-visuals-empty"
          role="status"
          className="my-3.5 not-prose flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#121212] text-xs text-[#555555] dark:text-[#A3A3A3]"
        >
          <div className="flex items-center gap-2 min-w-0">
            {fetchError ? (
              <AlertCircle size={16} className="shrink-0 text-amber-500" />
            ) : (
              <ImageOff size={16} className="shrink-0 opacity-70" />
            )}
            <span className="truncate">
              {fetchError
                ? `Couldn't load images for ${subjectLabel || 'this search'}.`
                : `No verified images found for ${subjectLabel || 'this search'}.`}
            </span>
          </div>
          <button
            type="button"
            data-testid="editorial-visuals-retry"
            onClick={() => setRetryCount((c) => c + 1)}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E5E5E5] dark:border-[#2D2D2D] bg-white dark:bg-[#1A1A1A] text-[#111111] dark:text-[#F5F5F5] hover:bg-[#F3F4F6] dark:hover:bg-[#242424] transition-colors cursor-pointer"
          >
            <RotateCcw size={12} />
            <span>Retry</span>
          </button>
        </div>
      );
    }
    return null;
  }

  const isPortraitSubject =
    detection.category === 'person' || detection.category === 'character';

  return (
    <EditorialImageMosaic
      images={images}
      subjectLabel={subjectLabel}
      isComparison={detection.isComparison}
      isPortraitSubject={isPortraitSubject}
    />
  );
});

const DIAGRAM_LANGUAGES = new Set([
  'diagram',
  'architecture',
  'ascii',
  'mermaid',
  'flow',
  'flowchart',
  'sequence',
  'schema',
  'tree',
]);

export function isDiagramCodeLanguage(rawLang: string): boolean {
  const normalized = String(rawLang || '').toLowerCase().trim().split(':')[0];
  return DIAGRAM_LANGUAGES.has(normalized);
}

export function TechnicalDiagramBlock({
  code,
  language,
}: {
  code: string;
  language: string;
}) {
  const [copied, setCopied] = useState(false);

  const label = useMemo(() => {
    const clean = String(language || 'diagram').toLowerCase().split(':')[0];
    if (clean === 'mermaid') return 'Mermaid Diagram';
    if (clean === 'architecture') return 'Architecture Diagram';
    if (clean === 'sequence') return 'Sequence Diagram';
    if (clean === 'flowchart' || clean === 'flow') return 'Flow Diagram';
    if (clean === 'schema') return 'Schema Diagram';
    if (clean === 'tree') return 'Structure Tree';
    return 'Technical Diagram';
  }, [language]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard restrictions
    }
  };

  return (
    <div
      data-testid="technical-diagram-card"
      className="my-4 not-prose w-full min-w-0 rounded-2xl border border-[#E5E5E5] dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#0D0D0D] overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-[#EAEAEA] dark:border-[#222222] bg-[#F4F4F4] dark:bg-[#141414]">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#555555] dark:text-[#A3A3A3]">
          {label}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-[#555555] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-[#FFFFFF] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          aria-label="Copy diagram"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <div className="overflow-x-auto p-4">
        <pre className="m-0 font-mono text-[12px] sm:text-[13px] leading-[1.45] text-[#18181B] dark:text-[#EDEDED] whitespace-pre">
          {code}
        </pre>
      </div>
    </div>
  );
}
