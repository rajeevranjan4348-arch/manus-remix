import type { GalaxyComponent, GalaxyManifest, GalaxyTrait } from '../types';

export const GALAXY_MANIFEST_URL = '/galaxy/manifest.json';
export const GALAXY_MANIFEST_BASE = '/galaxy/';

const CATEGORY_IDS = new Set<string>([
  'buttons',
  'cards',
  'loaders',
  'inputs',
  'toggles',
  'switches',
  'animations',
  'background-effects',
  'text-effects',
  'navigation',
  'interactive-elements',
  'other',
]);

const TRAIT_IDS = new Set<string>([
  'animated',
  'interactive',
  'background',
  'text',
  'navigation',
  'svg',
]);

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

/** The lightweight index that points at the component record parts. */
export interface GalaxyManifestIndex {
  version: number;
  source: string;
  license: string;
  attribution: string;
  total: number;
  counts: Record<string, number>;
  parts: string[];
}

/**
 * Validates one manifest record. Returns null when the record is malformed so a
 * single bad row can never take the whole gallery down.
 */
export function parseGalaxyComponent(value: unknown): GalaxyComponent | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || !record.id) return null;
  if (typeof record.name !== 'string') return null;
  if (typeof record.author !== 'string') return null;
  if (typeof record.category !== 'string' || !CATEGORY_IDS.has(record.category)) return null;
  if (!isStringArray(record.tags)) return null;
  if (!isStringArray(record.traits)) return null;

  const traits = record.traits.filter((trait): trait is GalaxyTrait => TRAIT_IDS.has(trait));

  return {
    id: record.id,
    name: record.name,
    author: record.author,
    category: record.category as GalaxyComponent['category'],
    tags: record.tags,
    traits,
    styleMode: record.styleMode === 'tailwind' ? 'tailwind' : 'custom',
    roots: typeof record.roots === 'number' ? record.roots : 1,
    bytes: typeof record.bytes === 'number' ? record.bytes : 0,
  };
}

/**
 * Validates a payload that carries component records and drops any malformed
 * rows.
 */
export function parseGalaxyManifest(value: unknown): GalaxyManifest {
  if (!value || typeof value !== 'object') {
    throw new Error('Galaxy manifest is not an object');
  }
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.components)) {
    throw new Error('Galaxy manifest is missing a components array');
  }
  const components = record.components
    .map(parseGalaxyComponent)
    .filter((component): component is GalaxyComponent => component !== null);

  return {
    version: typeof record.version === 'number' ? record.version : 1,
    source: typeof record.source === 'string' ? record.source : '',
    license: typeof record.license === 'string' ? record.license : 'MIT',
    attribution: typeof record.attribution === 'string' ? record.attribution : '',
    total: components.length,
    counts:
      record.counts && typeof record.counts === 'object'
        ? (record.counts as Record<string, number>)
        : {},
    components,
  };
}

/** Validates the manifest index that lists the component record parts. */
export function parseGalaxyManifestIndex(value: unknown): GalaxyManifestIndex {
  if (!value || typeof value !== 'object') {
    throw new Error('Galaxy manifest index is not an object');
  }
  const record = value as Record<string, unknown>;
  if (!isStringArray(record.parts) || record.parts.length === 0) {
    throw new Error('Galaxy manifest index is missing its part list');
  }
  return {
    version: typeof record.version === 'number' ? record.version : 1,
    source: typeof record.source === 'string' ? record.source : '',
    license: typeof record.license === 'string' ? record.license : 'MIT',
    attribution: typeof record.attribution === 'string' ? record.attribution : '',
    total: typeof record.total === 'number' ? record.total : 0,
    counts:
      record.counts && typeof record.counts === 'object'
        ? (record.counts as Record<string, number>)
        : {},
    parts: record.parts,
  };
}

let manifestPromise: Promise<GalaxyManifest> | null = null;

/**
 * Loads (and memoises) the galaxy metadata index.
 *
 * The index is a tiny file that points at the component record parts. The parts
 * are fetched in parallel and merged, which keeps every individual request
 * small while the library still arrives in one round trip's worth of time.
 */
export function loadGalaxyManifest(): Promise<GalaxyManifest> {
  if (!manifestPromise) {
    manifestPromise = fetch(GALAXY_MANIFEST_URL)
      .then((response) => {
        if (!response.ok) {
          throw new Error('Failed to load galaxy manifest (' + response.status + ')');
        }
        return response.json();
      })
      .then((value) => parseGalaxyManifestIndex(value))
      .then((index) =>
        Promise.all(
          index.parts.map((part) =>
            fetch(GALAXY_MANIFEST_BASE + part)
              .then((response) => {
                if (!response.ok) {
                  throw new Error('Failed to load galaxy manifest part ' + part);
                }
                return response.json();
              })
          )
        )
          .then((parts) => {
            const components: GalaxyComponent[] = [];
            for (const part of parts) {
              for (const component of parseGalaxyManifest(part).components) {
                components.push(component);
              }
            }
            return {
              version: index.version,
              source: index.source,
              license: index.license,
              attribution: index.attribution,
              total: components.length,
              counts: index.counts,
              components,
            };
          })
      )
      .catch((error) => {
        // Allow a later retry if the first attempt failed (e.g. offline start).
        manifestPromise = null;
        throw error;
      });
  }
  return manifestPromise;
}

/** Test helper — resets the memoised manifest. */
export function resetGalaxyManifestCache(): void {
  manifestPromise = null;
}
