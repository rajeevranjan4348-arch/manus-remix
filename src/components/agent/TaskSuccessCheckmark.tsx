import React from 'react';
import { cn } from '@/lib/utils';

export interface TaskSuccessCheckmarkProps {
  size?: 'xs' | 'sm' | 'md';
  label?: string;
  showRing?: boolean;
  className?: string;
  testId?: string;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md', { box: string; svg: number }> = {
  xs: { box: 'w-4 h-4', svg: 10 },
  sm: { box: 'w-5 h-5', svg: 12 },
  md: { box: 'w-6 h-6', svg: 14 },
};

/**
 * Smooth spring-and-checkmark success indicator for completed tasks and steps.
 * Uses compositor-only CSS spring scaling + SVG path draw-in, respecting prefers-reduced-motion.
 */
export function TaskSuccessCheckmark({
  size = 'sm',
  label,
  showRing = true,
  className,
  testId = 'task-success-checkmark',
}: TaskSuccessCheckmarkProps) {
  const dims = SIZE_CLASSES[size];

  return (
    <span
      data-testid={testId}
      className={cn(
        'relative inline-flex items-center justify-center shrink-0',
        label ? 'gap-1.5' : undefined,
        className
      )}
    >
      <span
        className={cn(
          'manus-task-success-spring relative inline-flex items-center justify-center rounded-full bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] shrink-0',
          dims.box
        )}
        aria-hidden="true"
      >
        {showRing && (
          <span
            className="manus-task-success-ring pointer-events-none absolute -inset-1 rounded-full border border-[#000000]/35 dark:border-[#FFFFFF]/40"
            aria-hidden="true"
          />
        )}
        <svg
          width={dims.svg}
          height={dims.svg}
          viewBox="0 0 16 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="overflow-visible"
          aria-hidden="true"
        >
          <path
            d="M3.2 8.4L6.5 11.7L12.8 4.8"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="manus-task-success-check"
          />
        </svg>
      </span>
      {label && (
        <span className="manus-task-success-label text-xs font-medium text-[#000000] dark:text-[#FFFFFF]">
          {label}
        </span>
      )}
    </span>
  );
}
