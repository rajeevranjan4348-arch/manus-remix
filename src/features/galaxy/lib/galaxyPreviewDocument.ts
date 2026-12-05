import type { GalaxyStyleMode, GalaxySurface } from '../types';

/**
 * Builds the standalone document used to render a Galaxy component inside the
 * preview iframe.
 *
 * The component's own HTML + CSS are injected verbatim — nothing is rewritten,
 * re-coloured or re-styled. The only addition is a minimal base stylesheet
 * that reproduces the framing Uiverse.io uses for previews (reset box sizing,
 * no body margin, centred single-root components) and is always injected
 * *before* the component stylesheet so the component always wins.
 */

const BASE_STYLES = [
  '*,*::before,*::after{box-sizing:border-box;}',
  'html{height:100%;-webkit-text-size-adjust:100%;}',
  'body{margin:0;min-height:100%;padding:16px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;display:flex;align-items:center;justify-content:center;}',
  'body[data-galaxy-multi-root]{display:block;}',
].join('\n');

export interface GalaxyPreviewDocumentOptions {
  /** Number of top-level elements in the component markup. */
  roots?: number;
  /** Background painted behind the component inside the frame. */
  surface?: GalaxySurface;
  /**
   * How the component is styled. 'tailwind' components were authored against
   * Tailwind's preflight reset, 'custom' components ship their own stylesheet
   * and must not have their CSS disturbed.
   */
  styleMode?: GalaxyStyleMode;
  /** Adds the `dark` class so Tailwind `dark:` utilities follow the app theme. */
  dark?: boolean;
}

/** Stylesheet that carries the Tailwind utilities the library relies on. */
const TAILWIND_STYLESHEET = '/galaxy/galaxy-tailwind.css';
/** Stylesheet without Tailwind's preflight, for components with their own CSS. */
const UTILITIES_STYLESHEET = '/galaxy/galaxy-utilities.css';

export function buildGalaxyPreviewDocument(
  source: string,
  options: GalaxyPreviewDocumentOptions = {}
): string {
  const roots = options.roots === undefined ? 1 : options.roots;
  const surface = options.surface || 'transparent';
  const styleMode = options.styleMode || 'custom';
  const stylesheet = styleMode === 'tailwind' ? TAILWIND_STYLESHEET : UTILITIES_STYLESHEET;
  const background =
    surface === 'light' ? '#ffffff' : surface === 'dark' ? '#0b0b0b' : 'transparent';

  const base = BASE_STYLES.replace('body{margin:0;', 'body{margin:0;background:' + background + ';');
  const bodyAttributes = roots > 1 ? ' data-galaxy-multi-root="true"' : '';

  return [
    '<!doctype html>',
    '<html lang="en"' + (options.dark ? ' class="dark"' : '') + '>',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<link rel="stylesheet" href="' + stylesheet + '">',
    '<style>' + base + '</style>',
    '</head>',
    '<body' + bodyAttributes + '>',
    source,
    '</body>',
    '</html>',
  ].join('');
}

/** Splits a Galaxy source file into its markup and its stylesheet. */
export function splitGalaxySource(source: string): { markup: string; css: string } {
  const styles: string[] = [];
  const markup = source
    .replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_match, css: string) => {
      styles.push(css);
      return '';
    })
    .trim();
  return { markup, css: styles.join('\n\n').trim() };
}

const sourceCache = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

/**
 * Fetches the original component source, memoised per session. The HTTP cache
 * usually serves repeat requests, this avoids re-parsing the response body.
 */
export function loadGalaxySource(src: string): Promise<string> {
  const cached = sourceCache.get(src);
  if (cached !== undefined) return Promise.resolve(cached);

  const pending = inflight.get(src);
  if (pending) return pending;

  const request = fetch(src)
    .then((response) => {
      if (!response.ok) {
        throw new Error('Failed to load ' + src + ' (' + response.status + ')');
      }
      return response.text();
    })
    .then((text) => {
      sourceCache.set(src, text);
      inflight.delete(src);
      return text;
    })
    .catch((error) => {
      inflight.delete(src);
      throw error;
    });

  inflight.set(src, request);
  return request;
}
