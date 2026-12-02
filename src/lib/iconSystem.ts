/**
 * Shared Icon Sizing & Stroke System for Deku AI
 * Provides consistent visual weight and scale hierarchy across the app
 * while preserving existing component proportions and touch targets.
 */
export const ICON_SIZE = {
  /** Compact inline metadata, badges, and pill dismiss buttons */
  xs: 14,
  /** Secondary icons in menus, inputs, and chips */
  secondary: 16,
  /** Compact buttons and dropdown items */
  compact: 18,
  /** Standard interactive icons across composer, headers, and cards */
  standard: 20,
  /** Primary navigation icons */
  nav: 22,
  /** Important action icons */
  action: 22,
} as const;

export const ICON_STROKE = {
  subtle: 1.85,
  standard: 2.0,
  emphasis: 2.25,
} as const;
