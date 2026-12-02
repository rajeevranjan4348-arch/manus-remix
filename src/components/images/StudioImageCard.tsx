import React, { useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface StudioImageCardProps {
  src?: string;
  alt: string;
  label?: string;
  sublabel?: string;
  aspectClass?: string;
  /** Fallback gradient shown while loading or when the preview fails */
  tint?: string;
  onClick?: () => void;
  className?: string;
  eager?: boolean;
}

/**
 * Image-first card with skeleton shimmer, smooth fade-in loading,
 * graceful error fallback and subtle press animation.
 */
export const StudioImageCard = React.memo(function StudioImageCard({
  src,
  alt,
  label,
  sublabel,
  aspectClass,
  tint,
  onClick,
  className,
  eager,
}: StudioImageCardProps) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>(
    src ? 'loading' : 'error'
  );

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label || alt}
      className={cn(
        'is-card group relative block w-full overflow-hidden rounded-2xl bg-neutral-200 dark:bg-neutral-900 text-left ring-1 ring-inset ring-black/10 dark:ring-white/10 hover:ring-black/20 dark:hover:ring-white/20',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70',
        aspectClass,
        className
      )}
    >
      {status !== 'loaded' && (
        <div
          className="absolute inset-0"
          aria-hidden="true"
          style={
            status === 'error'
              ? { background: tint || 'linear-gradient(160deg, #27272a, #18181b)' }
              : undefined
          }
        >
          {status === 'loading' && <div className="is-skeleton absolute inset-0" />}
        </div>
      )}

      {status !== 'error' && src && (
        <img
          src={src}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={() => setStatus('loaded')}
          onError={() => setStatus('error')}
          className={cn(
            'absolute inset-0 h-full w-full object-cover transition-[opacity,transform] duration-500 ease-out group-hover:scale-[1.03]',
            status === 'loaded' ? 'opacity-100' : 'opacity-0'
          )}
        />
      )}

      {status === 'error' && (
        <div className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <ImageIcon className="h-8 w-8 text-white/40" />
        </div>
      )}

      {(label || sublabel) && (
        <>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/[0.85] via-black/40 to-transparent" />
          <div className="pointer-events-none absolute bottom-3 left-3 right-3">
            {label && (
              <span className="block text-sm font-semibold tracking-tight leading-tight text-white drop-shadow">
                {label}
              </span>
            )}
            {sublabel && (
              <span className="mt-0.5 block text-[11px] leading-tight text-neutral-300">
                {sublabel}
              </span>
            )}
          </div>
        </>
      )}
    </button>
  );
});
