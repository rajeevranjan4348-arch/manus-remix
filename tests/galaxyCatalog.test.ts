import { describe, it, expect } from 'vitest';
import {
  GALAXY_CATEGORIES,
  buildGalaxyCollections,
  filterGalaxyComponents,
  getComponentCategories,
  getGalaxyCategoryLabel,
  matchesGalaxyQuery,
  suggestGalaxyTags,
} from '../src/features/galaxy/lib/galaxyCatalog';
import type { GalaxyComponent } from '../src/features/galaxy/types';

function component(overrides: Partial<GalaxyComponent> = {}): GalaxyComponent {
  return {
    id: 'buttons/sample-button',
    name: 'sample button',
    author: 'someone',
    category: 'buttons',
    tags: ['button', 'hover'],
    traits: ['interactive'],
    roots: 1,
    bytes: 100,
    ...overrides,
  };
}

describe('Galaxy catalog', () => {
  it('exposes exactly the twelve collection definitions', () => {
    expect(GALAXY_CATEGORIES).toHaveLength(12);
    expect(new Set(GALAXY_CATEGORIES.map((c) => c.id)).size).toBe(12);
    for (const category of GALAXY_CATEGORIES) {
      expect(category.label.length).toBeGreaterThan(0);
      expect(category.description.length).toBeGreaterThan(0);
    }
  });

  it('places a component in its primary collection plus every trait collection', () => {
    const categories = getComponentCategories(
      component({ category: 'cards', traits: ['animated', 'interactive', 'svg'] })
    );
    expect(categories).toContain('cards');
    expect(categories).toContain('animations');
    expect(categories).toContain('interactive-elements');
    expect(categories).not.toContain('text-effects');
  });

  it('does not duplicate a category when the primary already matches a trait', () => {
    const categories = getComponentCategories(
      component({ category: 'interactive-elements', traits: ['interactive'] })
    );
    expect(categories).toEqual(['interactive-elements']);
  });

  it('counts a component once per collection it belongs to', () => {
    const components = [
      component({ id: 'a', category: 'cards', traits: ['animated'] }),
      component({ id: 'b', category: 'cards', traits: [] }),
    ];
    const { counts, byCategory } = buildGalaxyCollections(components);
    expect(counts.cards).toBe(2);
    expect(counts.animations).toBe(1);
    expect(byCategory.get('cards')).toHaveLength(2);
  });

  it('matches free text against name, author, tags and category', () => {
    const target = component({ name: 'glowing button', author: 'ada', tags: ['neon'] });
    expect(matchesGalaxyQuery(target, 'glowing')).toBe(true);
    expect(matchesGalaxyQuery(target, 'ADA')).toBe(true);
    expect(matchesGalaxyQuery(target, 'neon')).toBe(true);
    expect(matchesGalaxyQuery(target, 'buttons')).toBe(true);
    expect(matchesGalaxyQuery(target, 'missing')).toBe(false);
  });

  it('requires every term of a multi word query to match', () => {
    const target = component({ name: 'glowing button', author: 'ada' });
    expect(matchesGalaxyQuery(target, 'glowing button')).toBe(true);
    expect(matchesGalaxyQuery(target, 'glowing card')).toBe(false);
  });

  it('treats an empty query as matching everything', () => {
    expect(matchesGalaxyQuery(component(), '')).toBe(true);
    expect(matchesGalaxyQuery(component(), '   ')).toBe(true);
  });

  it('filters by category and by search term together', () => {
    const components = [
      component({ id: 'a', name: 'alpha button', category: 'buttons' }),
      component({ id: 'b', name: 'beta card', category: 'cards', traits: [] }),
    ];
    expect(filterGalaxyComponents(components, { category: 'cards' })).toHaveLength(1);
    expect(filterGalaxyComponents(components, { query: 'alpha' })).toHaveLength(1);
    expect(
      filterGalaxyComponents(components, { category: 'cards', query: 'alpha' })
    ).toHaveLength(0);
  });

  it('restricts results to an explicit id list for favourites and recents', () => {
    const components = [
      component({ id: 'a', name: 'alpha' }),
      component({ id: 'b', name: 'beta' }),
    ];
    const restricted = filterGalaxyComponents(components, { restrictToIds: ['b'] });
    expect(restricted).toHaveLength(1);
    expect(restricted[0].id).toBe('b');
    expect(filterGalaxyComponents(components, { restrictToIds: [] })).toHaveLength(0);
  });

  it('includes trait components in a trait collection filter', () => {
    const components = [
      component({ id: 'a', category: 'cards', traits: ['animated'] }),
      component({ id: 'b', category: 'buttons', traits: [] }),
    ];
    const animated = filterGalaxyComponents(components, { category: 'animations' });
    expect(animated).toHaveLength(1);
    expect(animated[0].id).toBe('a');
  });

  it('suggests matching tags ordered by frequency', () => {
    const components = [
      component({ id: 'a', tags: ['gradient', 'neon'] }),
      component({ id: 'b', tags: ['gradient'] }),
      component({ id: 'c', tags: ['glassmorphism'] }),
    ];
    expect(suggestGalaxyTags(components, 'grad')).toEqual(['gradient']);
    expect(suggestGalaxyTags(components, '')).toEqual([]);
  });

  it('resolves a label for every category id', () => {
    for (const category of GALAXY_CATEGORIES) {
      expect(getGalaxyCategoryLabel(category.id)).toBe(category.label);
    }
  });
});
