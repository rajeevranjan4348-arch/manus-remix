/**
 * Galaxy UI Collection — registry.
 *
 * Data files under /src/data/galaxy/categories/*.json are generated verbatim from
 * the uiverse-io/galaxy repository (MIT). Each JSON file is code-split by Vite and
 * loaded lazily, so the collection adds zero cost to the initial app bundle.
 *
 * Discovery snapshot (uiverse-io/galaxy @ main): 3,802 components across 11
 * categories. The curated registry below integrates 110 representative components
 * (author-diverse) covering every category; each entry keeps the original,
 * unmodified HTML + CSS.
 */
import type { GalaxyCategoryData, GalaxyCategoryMeta } from './types';

/** Categories mirrored from the source repository directory structure. */
export const GALAXY_CATEGORY_META: GalaxyCategoryMeta[] = [
  { id: 'buttons', label: 'Buttons', sourceDir: 'Buttons' },
  { id: 'cards', label: 'Cards', sourceDir: 'Cards' },
  { id: 'loaders', label: 'Loaders', sourceDir: 'loaders' },
  { id: 'toggle-switches', label: 'Toggle Switches', sourceDir: 'Toggle-switches' },
  { id: 'checkboxes', label: 'Checkboxes', sourceDir: 'Checkboxes' },
  { id: 'forms', label: 'Forms', sourceDir: 'Forms' },
  { id: 'inputs', label: 'Inputs', sourceDir: 'Inputs' },
  { id: 'notifications', label: 'Notifications', sourceDir: 'Notifications' },
  { id: 'patterns', label: 'Patterns', sourceDir: 'Patterns' },
  { id: 'radio-buttons', label: 'Radio Buttons', sourceDir: 'Radio-buttons' },
  { id: 'tooltips', label: 'Tooltips', sourceDir: 'Tooltips' },
];

const categoryModules = import.meta.glob('/src/data/galaxy/categories/*.json') as Record<
  string,
  () => Promise<{ default: GalaxyCategoryData }>
>;

function modulePathFor(categoryId: string): string | null {
  const entry = Object.keys(categoryModules).find((p) =>
    p.endsWith(`/categories/${categoryId}.json`),
  );
  return entry ?? null;
}

/** Lazily load one category's component data (cached by the bundler per chunk). */
export async function loadGalaxyCategory(categoryId: string): Promise<GalaxyCategoryData> {
  const path = modulePathFor(categoryId);
  if (!path) {
    return { category: categoryId, label: categoryId, components: [] };
  }
  const mod = await categoryModules[path]();
  return mod.default;
}

/** Warm every category chunk (used for pointer-intent preloading on the page). */
export function preloadGalaxyCategoryData(): void {
  for (const path of Object.keys(categoryModules)) {
    void categoryModules[path]().catch(() => {});
  }
}

/** Stable deep link to the original component file on GitHub. */
export function galaxySourceUrl(component: { sourcePath: string }): string {
  return `https://github.com/uiverse-io/galaxy/blob/main/${component.sourcePath}`;
}
