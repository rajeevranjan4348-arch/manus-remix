import React, { useState } from 'react';
import { cn } from '@/lib/utils';

interface StudioImageCardProps {
  title: string;
  image: string;
  aspectClassName?: string;
  eager?: boolean;
  isSelected?: boolean;
  onClick: () => void;
  topRightSlot?: React.ReactNode;
  testId?: string;
}

/**
 * Pure image-first card for Deku AI Image Studio.
 * Uses skeleton shimmer loading, smooth GPU opacity/scale transitions,
 * lazy decoding for low-RAM devices, and high-contrast gradient text readability.
 */
export const StudioImageCard = React.memo(function StudioImageCard({
  title,
  image,
  aspectClassName = 'aspect-[1/1.08]',
  eager = false,
  isSelected = false,
  onClick,
  topRightSlot,
  testId,
}: StudioImageCardProps) {
  const [loaded, setLoaded] = useState(false);

  return (
    <div className="relative group">
      <button
        type="button"
        data-testid={testId}
        onClick={onClick}
        className={cn(
          'relative block w-full overflow-hidden rounded-[22px] bg-[#161618] text-left',
          'select-none touch-manipulation focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80',
          'transition-transform duration-200 ease-out will-change-transform motion-reduce:transition-none',
          'active:scale-[0.97] md:hover:scale-[1.015]',
          isSelected && 'ring-2 ring-white/90',
          aspectClassName
        )}
      >
        {/* Loading Skeleton Shimmer */}
        {!loaded && (
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[#18181b] animate-pulse motion-reduce:animate-none"
          />
        )}

        <img
          src={image}
          alt={title}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setLoaded(true)}
          className={cn(
            'h-full w-full object-cover transition-opacity duration-300 ease-out motion-reduce:transition-none',
            loaded ? 'opacity-100' : 'opacity-0'
          )}
        />

        {/* Subtle bottom-up gradient overlay for crisp label contrast */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[44%] bg-gradient-to-t from-black/80 via-black/35 to-transparent"
        />

        {/* Bold white title over bottom-left */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3.5 sm:p-4">
          <span className="block text-[15px] sm:text-[16px] font-semibold leading-[1.2] tracking-[-0.015em] text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]">
            {title}
          </span>
        </div>
      </button>

      {topRightSlot && (
        <div className="absolute top-2.5 right-2.5 z-10">{topRightSlot}</div>
      )}
    </div>
  );
});
