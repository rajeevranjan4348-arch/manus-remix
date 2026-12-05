/**
 * Galaxy UI Collection — shared types.
 *
 * Component sources originate from the uiverse-io/galaxy repository (MIT licensed).
 * See THIRD_PARTY_NOTICES/Uiverse-Galaxy-LICENSE.txt for attribution.
 */

/** A single original Galaxy component (verbatim HTML + CSS from the source repo). */
export interface GalaxyComponent {
  /** Stable id, e.g. "Buttons/adamgiebl_big-ape-36.html" (category dir + file name). */
  id: string;
  /** Machine category id, e.g. "buttons". */
  category: string;
  /** Original author handle from the file name prefix. */
  author: string;
  /** Component name from the file name suffix. */
  name: string;
  /** Path inside the uiverse-io/galaxy repository, e.g. "Buttons/adamgiebl_big-ape-36.html". */
  sourcePath: string;
  /** Original, unmodified component source (HTML fragment + <style> block). */
  html: string;
}

/** Shape of one generated /src/data/galaxy/categories/<id>.json file. */
export interface GalaxyCategoryData {
  category: string;
  label: string;
  components: GalaxyComponent[];
}

/** Static metadata for a Galaxy category (labels/counts come from data files at runtime). */
export interface GalaxyCategoryMeta {
  id: string;
  label: string;
  /** Source directory name inside the galaxy repository. */
  sourceDir: string;
}
