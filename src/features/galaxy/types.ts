/**
 * Galaxy UI Collection — shared types.
 *
 * Components originate from https://github.com/uiverse-io/galaxy (MIT,
 * (c) Uiverse.io) and are served verbatim from /galaxy/**. The metadata below is
 * derived by `scripts/build-galaxy-manifest.mjs`.
 */

/** The twelve collections the Galaxy UI Collection exposes. */
export type GalaxyCategoryId =
  | 'buttons'
  | 'cards'
  | 'loaders'
  | 'inputs'
  | 'toggles'
  | 'switches'
  | 'animations'
  | 'background-effects'
  | 'text-effects'
  | 'navigation'
  | 'interactive-elements'
  | 'other';

/** How a Galaxy component is styled. */
export type GalaxyStyleMode = 'custom' | 'tailwind';

/** Cross-cutting characteristics detected from a component's CSS/markup. */
export type GalaxyTrait =
  | 'animated'
  | 'interactive'
  | 'background'
  | 'text'
  | 'navigation'
  | 'svg';

export interface GalaxyComponent {
  /** "<folder>/<author>_<slug>" — unique, and maps 1:1 to /galaxy/<id>.html */
  id: string;
  /** Human readable component name derived from the uiverse slug. */
  name: string;
  /** Original Uiverse creator. */
  author: string;
  /** Primary category, derived from the source folder. */
  category: GalaxyCategoryId;
  /** Uiverse tags. */
  tags: string[];
  /** Detected characteristics. */
  traits: GalaxyTrait[];
  /**
   * How the component is styled:
   *   'custom'   — ships its own <style> block.
   *   'tailwind' — written with Tailwind utilities, no <style> block.
   */
  styleMode: GalaxyStyleMode;
  /** Number of top-level elements in the component markup. */
  roots: number;
  /** Size of the original source file in bytes. */
  bytes: number;
}

export interface GalaxyManifest {
  version: number;
  source: string;
  license: string;
  attribution: string;
  total: number;
  counts: Record<string, number>;
  components: GalaxyComponent[];
}

export interface GalaxyCategoryDefinition {
  id: GalaxyCategoryId;
  label: string;
  description: string;
}

/** A component the user opened recently. */
export interface GalaxyRecentEntry {
  id: string;
  name: string;
  author: string;
  viewedAt: number;
}

/** Background used behind a component preview. */
export type GalaxySurface = 'transparent' | 'light' | 'dark';
