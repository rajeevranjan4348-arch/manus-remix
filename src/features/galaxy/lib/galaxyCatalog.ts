import type {
  GalaxyCategoryDefinition,
  GalaxyCategoryId,
  GalaxyComponent,
  GalaxyTrait,
} from '../types';

/**
 * The category taxonomy for the Galaxy UI Collection.
 *
 * The first eight are derived from the source folders of the Galaxy library
 * (buttons, cards, loaders, inputs, forms, checkboxes, radio-buttons,
 * toggle-switches, tooltips, notifications, patterns). The last four are
 * cross-cutting collections computed from each component's CSS and markup, so
 * every category is populated from the same centralised collection.
 */
export const GALAXY_CATEGORIES: readonly GalaxyCategoryDefinition[] = [
  {
    id: 'buttons',
    label: 'Buttons',
    description: 'Clickable controls with hover, press and focus states.',
  },
  {
    id: 'cards',
    label: 'Cards',
    description: 'Content containers, pricing tiles and profile panels.',
  },
  {
    id: 'loaders',
    label: 'Loaders',
    description: 'Progress, spinners and animated loading indicators.',
  },
  {
    id: 'inputs',
    label: 'Inputs',
    description: 'Text fields, form rows and input groups.',
  },
  {
    id: 'toggles',
    label: 'Toggles',
    description: 'Checkboxes and radio buttons.',
  },
  {
    id: 'switches',
    label: 'Switches',
    description: 'Toggle switches and sliding on/off controls.',
  },
  {
    id: 'animations',
    label: 'Animations',
    description: 'Components driven by CSS keyframe animations.',
  },
  {
    id: 'background-effects',
    label: 'Background Effects',
    description: 'Animated, glowing and gradient backgrounds.',
  },
  {
    id: 'text-effects',
    label: 'Text Effects',
    description: 'Animated type, glowing letters and kinetic headlines.',
  },
  {
    id: 'navigation',
    label: 'Navigation',
    description: 'Menus, dropdowns, tab bars and link lists.',
  },
  {
    id: 'interactive-elements',
    label: 'Interactive Elements',
    description: 'Anything that responds to hover, press or focus.',
  },
  {
    id: 'other',
    label: 'Other Components',
    description: 'Patterns and everything that does not fit elsewhere.',
  },
] as const;

/** Which collection a trait contributes to, if any. */
export const GALAXY_TRAIT_CATEGORY: Record<GalaxyTrait, GalaxyCategoryId | null> = {
  animated: 'animations',
  interactive: 'interactive-elements',
  background: 'background-effects',
  text: 'text-effects',
  navigation: 'navigation',
  svg: null,
};

const CATEGORY_LABEL_BY_ID = new Map<GalaxyCategoryId, string>(
  GALAXY_CATEGORIES.map((category) => [category.id, category.label])
);

/** Returns every collection a component belongs to (primary + trait based). */
export function getComponentCategories(component: GalaxyComponent): GalaxyCategoryId[] {
  const categories: GalaxyCategoryId[] = [component.category];
  for (const trait of component.traits) {
    const mapped = GALAXY_TRAIT_CATEGORY[trait];
    if (mapped && !categories.includes(mapped)) {
      categories.push(mapped);
    }
  }
  return categories;
}

/** Returns the display label for a category id. */
export function getGalaxyCategoryLabel(id: GalaxyCategoryId): string {
  return CATEGORY_LABEL_BY_ID.get(id) ?? id;
}

/**
 * Groups components by every collection they belong to and returns the size of
 * each collection. A component is counted in each of its collections, so the
 * counts intentionally overlap.
 */
export function buildGalaxyCollections(components: readonly GalaxyComponent[]): {
  byCategory: Map<GalaxyCategoryId, GalaxyComponent[]>;
  counts: Record<GalaxyCategoryId, number>;
} {
  const byCategory = new Map<GalaxyCategoryId, GalaxyComponent[]>();
  for (const definition of GALAXY_CATEGORIES) {
    byCategory.set(definition.id, []);
  }

  for (const component of components) {
    for (const category of getComponentCategories(component)) {
      const bucket = byCategory.get(category);
      if (bucket) {
        bucket.push(component);
      }
    }
  }

  const counts = {} as Record<GalaxyCategoryId, number>;
  for (const definition of GALAXY_CATEGORIES) {
    counts[definition.id] = byCategory.get(definition.id)?.length ?? 0;
  }

  return { byCategory, counts };
}

/** Lower-cased haystack used for search matching. */
function buildHaystack(component: GalaxyComponent): string {
  return [
    component.name,
    component.author,
    component.id,
    getGalaxyCategoryLabel(component.category),
    component.tags.join(' '),
  ]
    .join(' ')
    .toLowerCase();
}

const haystackCache = new WeakMap<GalaxyComponent, string>();

function getHaystack(component: GalaxyComponent): string {
  const cached = haystackCache.get(component);
  if (cached !== undefined) return cached;
  const haystack = buildHaystack(component);
  haystackCache.set(component, haystack);
  return haystack;
}

/**
 * Matches a component against a free-text query. Every whitespace separated
 * term must appear somewhere in the component's name, author, tags, id or
 * category, which keeps multi-word queries predictable.
 */
export function matchesGalaxyQuery(component: GalaxyComponent, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = getHaystack(component);
  return terms.every((term) => haystack.includes(term));
}

export interface GalaxyFilterOptions {
  query?: string;
  category?: GalaxyCategoryId | 'all';
  /** Restrict to a specific set of component ids (favourites / recents). */
  restrictToIds?: readonly string[] | null;
}

/** Applies the collection's search, category and id filters. */
export function filterGalaxyComponents(
  components: readonly GalaxyComponent[],
  options: GalaxyFilterOptions
): GalaxyComponent[] {
  const query = options.query?.trim() ?? '';
  const category = options.category ?? 'all';
  const restrict = options.restrictToIds;

  return components.filter((component) => {
    if (restrict && !restrict.includes(component.id)) return false;
    if (category !== 'all') {
      if (!getComponentCategories(component).includes(category)) return false;
    }
    if (query && !matchesGalaxyQuery(component, query)) return false;
    return true;
  });
}

/**
 * Suggests the tags that match a query, most frequent first. Used to power the
 * quick filter chips under the search field.
 */
export function suggestGalaxyTags(
  components: readonly GalaxyComponent[],
  query: string,
  limit = 8
): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const tally = new Map<string, number>();
  for (const component of components) {
    for (const tag of component.tags) {
      if (tag.includes(needle)) {
        tally.set(tag, (tally.get(tag) ?? 0) + 1);
      }
    }
  }
  return [...tally.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([tag]) => tag);
}
