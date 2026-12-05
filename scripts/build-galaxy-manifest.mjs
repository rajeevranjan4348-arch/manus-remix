/**
 * Galaxy UI Collection — manifest generator
 *
 * Scans the vendored Uiverse "galaxy" component library in `public/galaxy/`
 * and emits `public/galaxy/manifest.json`, the metadata index that powers the
 * Galaxy UI Collection (search, category navigation, favourites, recent views).
 *
 * The original component HTML files are NEVER modified — they are copied
 * verbatim from https://github.com/uiverse-io/galaxy (MIT, © Uiverse.io) and are
 * what the browser renders. This script only derives *metadata* from them.
 *
 * Usage: node scripts/build-galaxy-manifest.mjs [--check]
 *   --check  exits non-zero when the committed manifest is out of date.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const galaxyDir = path.join(rootDir, 'public', 'galaxy');
const manifestPath = path.join(galaxyDir, 'manifest.json');

/** Folder (in public/galaxy) -> primary category id. */
const FOLDER_CATEGORY = {
  buttons: 'buttons',
  cards: 'cards',
  loaders: 'loaders',
  inputs: 'inputs',
  forms: 'inputs',
  checkboxes: 'toggles',
  'radio-buttons': 'toggles',
  'toggle-switches': 'switches',
  tooltips: 'interactive-elements',
  notifications: 'interactive-elements',
  patterns: 'other',
};

/** Tag keywords that mark a component as a navigation affordance. */
const NAVIGATION_TAG_RE =
  /\b(nav|navbar|navigation|menu|menuicon|hamburger|dropdown|tabs?|breadcrumb|pagination|toolbar)\b/;

/** Tag keywords that mark a component as a text effect. */
const TEXT_TAG_RE = /\b(text effect|text animation|typing|typography|gradient text|neon text)\b/;

/** Tag keywords that mark a component as a background effect. */
const BACKGROUND_TAG_RE = /\b(gradient|background|bg effect|glow|neon|shadow|blur)\b/;

/** Extracts the author + tags from the Uiverse attribution comment. */
const ATTRIBUTION_RE = /\/\*\s*From Uiverse\.io by\s+(.+?)\s*-\s*Tags:\s*([\s\S]*?)\*\//;

/** Pulls every `@keyframes { ... }` body out of a stylesheet. */
function extractKeyframeBodies(css) {
  const bodies = [];
  const re = /@keyframes\s+[\w-]+\s*\{/g;
  let match;
  while ((match = re.exec(css)) !== null) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    bodies.push(css.slice(re.lastIndex, i - 1));
    re.lastIndex = i;
  }
  return bodies.join('\n');
}

/** Splits a Galaxy file into its markup and its stylesheet. */
function splitComponent(source) {
  const styleMatch = source.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
  const css = styleMatch ? styleMatch[1] : '';
  const markup = source.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '').trim();
  return { css, markup };
}

/**
 * Counts the top-level elements of a component's markup. Galaxy components are
 * almost always a single root element (3742/3802); the preview document uses
 * this to pick a centred layout for single-root components and a stacked layout
 * for the remaining multi-root ones.
 */
function countRootElements(markup) {
  const source = markup.replace(/<!--[\s\S]*?-->/g, '');
  let depth = 0;
  let roots = 0;
  const tagRe = /<(\/)?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/g;
  let match;
  while ((match = tagRe.exec(source)) !== null) {
    const [, closing, , selfClosing] = match;
    if (closing) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0) roots += 1;
    if (!selfClosing) depth += 1;
  }
  return roots;
}

/** Turns a uiverse slug into a human readable title. */
function humanize(slug) {
  return slug
    .replace(/-\d+$/, '')
    .split('-')
    .filter(Boolean)
    .join(' ')
    .trim();
}

/** Derives `author` and `slug` from a Galaxy filename. */
function splitFileName(fileName) {
  const base = fileName.replace(/\.html$/i, '');
  const idx = base.lastIndexOf('_');
  if (idx === -1) return { author: 'unknown', slug: base };
  return { author: base.slice(0, idx), slug: base.slice(idx + 1) };
}

function parseTags(raw) {
  return raw
    .split(',')
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean);
}

/** Walks the galaxy directory and returns one metadata record per component. */
function collectComponents() {
  const components = [];
  for (const folder of fs.readdirSync(galaxyDir, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const category = FOLDER_CATEGORY[folder.name];
    if (!category) continue;
    const dir = path.join(galaxyDir, folder.name);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
      const filePath = path.join(dir, entry.name);
      const source = fs.readFileSync(filePath, 'utf8');
      const { css, markup } = splitComponent(source);

      // Components that ship no <style> block are written with Tailwind
      // utility classes and need the Tailwind runtime (preflight included) to
      // render correctly.
      const styleMode = /<style[^>]*>/i.test(source) ? 'custom' : 'tailwind';

      const attribution = source.match(ATTRIBUTION_RE);
      const fileAuthor = splitFileName(entry.name);
      const author = attribution ? attribution[1].trim() : fileAuthor.author;
      const tags = attribution ? parseTags(attribution[2]) : [];

      const keyframes = extractKeyframeBodies(css);
      const animated = keyframes.length > 0;
      const interactive = /:hover|:active|:focus-within/.test(css);
      const usesSvg = /<svg[\s>]/i.test(markup);

      const backgroundEffect =
        /background|filter|backdrop-filter|box-shadow/i.test(keyframes) ||
        BACKGROUND_TAG_RE.test(tags.join(' '));
      const textEffect =
        /letter-spacing|text-shadow|text-fill|-webkit-text-stroke|word-spacing/i.test(keyframes) ||
        /background-clip\s*:\s*text/i.test(css) ||
        TEXT_TAG_RE.test(tags.join(' '));
      const isLinkList =
        /<(ul|ol)[\s>]/i.test(markup) && /<li[\s>]/i.test(markup) && /<a[\s>]/i.test(markup);
      const navigation =
        /<nav[\s>]/i.test(markup) ||
        NAVIGATION_TAG_RE.test(tags.join(' ')) ||
        isLinkList;

      const traits = [];
      if (animated) traits.push('animated');
      if (interactive) traits.push('interactive');
      if (backgroundEffect) traits.push('background');
      if (textEffect) traits.push('text');
      if (navigation) traits.push('navigation');
      if (usesSvg) traits.push('svg');

      components.push({
        // The file base name (author_slug) is unique across the whole library and
        // maps 1:1 onto the served path: /galaxy/<id>.html
        id: `${folder.name}/${entry.name.replace(/\.html$/i, '')}`,
        name: humanize(fileAuthor.slug),
        author,
        category,
        tags,
        traits,
        styleMode,
        roots: countRootElements(markup),
        bytes: Buffer.byteLength(source, 'utf8'),
      });
    }
  }

  components.sort((a, b) => a.id.localeCompare(b.id));
  return components;
}

function buildManifest() {
  const components = collectComponents();
  const counts = {};
  for (const component of components) {
    counts[component.category] = (counts[component.category] || 0) + 1;
  }
  return {
    version: 1,
    source: 'https://github.com/uiverse-io/galaxy',
    license: 'MIT',
    attribution: 'UI elements by their original creators, curated by Uiverse.io.',
    total: components.length,
    counts,
    components,
  };
}

function main() {
  if (!fs.existsSync(galaxyDir)) {
    console.error(`[galaxy] Missing ${galaxyDir}`);
    process.exit(1);
  }

  const manifest = buildManifest();
  const serialized = JSON.stringify(manifest);

  if (process.argv.includes('--check')) {
    if (!fs.existsSync(manifestPath)) {
      console.error('[galaxy] manifest.json is missing — run: node scripts/build-galaxy-manifest.mjs');
      process.exit(1);
    }
    const existing = fs.readFileSync(manifestPath, 'utf8');
    const existingHash = crypto.createHash('md5').update(existing.trim()).digest('hex');
    const nextHash = crypto.createHash('md5').update(serialized.trim()).digest('hex');
    if (existingHash !== nextHash) {
      console.error('[galaxy] manifest.json is out of date — run: node scripts/build-galaxy-manifest.mjs');
      process.exit(1);
    }
    console.log(`[galaxy] manifest.json is up to date (${manifest.total} components)`);
    return;
  }

  fs.writeFileSync(manifestPath, serialized, 'utf8');
  const kb = (Buffer.byteLength(serialized, 'utf8') / 1024).toFixed(1);
  console.log(
    `[galaxy] manifest.json written: ${manifest.total} components, ${kb} kB\n` +
      Object.entries(manifest.counts)
        .map(([key, value]) => `  ${key.padEnd(12)} ${value}`)
        .join('\n')
  );
}

main();
