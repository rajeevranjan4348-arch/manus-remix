/*
From Uiverse.io by dexter-st - https://uiverse.io/dexter-st/wicked-elephant-4
MIT License, Copyright (c) dexter-st
*/
import React from 'react';
import { cn } from '@/lib/utils';

/** Delay of the first letter, in seconds (matches the Uiverse source). */
const FIRST_LETTER_DELAY = 0.1;
/** Delay step between two letters, in seconds (matches the Uiverse source). */
const LETTER_DELAY_STEP = 0.10522;

export interface UiverseGeneratingLoaderProps {
  /** Word animated by the loader. */
  label?: string;
  /** Uniform scale applied to the whole loader (the Uiverse demo renders at 2). */
  scale?: number;
  /** Font size of the animated word. */
  fontSize?: string;
  /** Text colour of the animated word. */
  color?: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * "Generating" loader: a striped rainbow sparkle burst sweeps behind the word
 * while each letter pops in sequence.
 *
 * The markup mirrors the original Uiverse element; the CSS lives in
 * `src/index.css` under the `wel-` prefix so it cannot collide with the
 * global `.loader` / `.loader-wrapper` / `.loader-letter` rules that this
 * repo already ships for the 3D Sphere Loader.
 */
export function UiverseGeneratingLoader({
  label = 'Generating',
  scale,
  fontSize,
  color,
  className,
  style,
}: UiverseGeneratingLoaderProps) {
  const letters = Array.from(label);

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('wel-loader', className)}
      style={
        {
          ...(scale != null ? { '--wel-scale': scale } : null),
          ...(fontSize ? { '--wel-font-size': fontSize } : null),
          ...(color ? { '--wel-color': color } : null),
          ...style,
        } as React.CSSProperties
      }
    >
      <div className="wel-spark" aria-hidden="true" />
      {letters.map((letter, index) => (
        <span
          key={`${letter}-${index}`}
          className="wel-letter"
          style={{ animationDelay: `${FIRST_LETTER_DELAY + index * LETTER_DELAY_STEP}s` }}
          aria-hidden="true"
        >
          {letter}
        </span>
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

export default UiverseGeneratingLoader;
