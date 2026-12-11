#!/usr/bin/env node
/**
 * Builds the static, sanitized Galaxy UI Collection catalog from a local clone of
 * https://github.com/uiverse-io/galaxy.git (MIT License, Copyright (c) 2023 Uiverse.io).
 *
 * Output (written to /public/galaxy/):
 *   - manifest.json              : Compact metadata index for all components
 *   - chunks/<category-id>.json  : Per-category source code maps (lazy-loaded on demand)
 *   - galaxy-tailwind.css        : Compiled Tailwind CSS for Tailwind-mode components
 *   - LICENSE.txt                : Upstream MIT License notice
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const postcss = require('postcss');
const tailwindcss = require('tailwindcss');

const ROOT = path.resolve(import.meta.dirname, '..');
const SOURCE_DIR = process.argv[2] || '/tmp/uiverse-galaxy';
const OUT_DIR = path.join(ROOT, 'public', 'galaxy');
const CHUNKS_DIR = path.join(OUT_DIR, 'chunks');

const CATEGORY_DEFS = [
  { id: 'buttons', label: 'Buttons', description: 'Interactive buttons, CTAs, and hover-animated triggers' },
  { id: 'cards', label: 'Cards', description: 'Content cards, glass panels, 3D hover cards, and profiles' },
  { id: 'loaders', label: 'Loaders', description: 'Spinners, progress indicators, and loading animations' },
  { id: 'inputs', label: 'Inputs', description: 'Text fields, search bars, floating labels, and input controls' },
  { id: 'toggles', label: 'Toggles', description: 'Checkboxes, radio selectors, and stateful toggle controls' },
  { id: 'switches', label: 'Switches', description: 'Theme switches, sliding toggles, and tactile rocker controls' },
  { id: 'animations', label: 'Animations', description: 'Keyframe motion showcases, 3D cubes, morphs, and visual effects' },
  { id: 'background-effects', label: 'Background Effects', description: 'CSS patterns, geometric grids, gradients, and animated backdrops' },
  { id: 'text-effects', label: 'Text Effects', description: 'Glitch typography, glowing text, kinetic labels, and hover text' },
  { id: 'navigation', label: 'Navigation', description: 'Menus, hamburger toggles, segmented tabs, and navigation controls' },
  { id: 'interactive-elements', label: 'Interactive Elements', description: 'Tooltips, notifications, ratings, badges, and rich micro-interactions' },
  { id: 'other-components', label: 'Other Components', description: 'Complete forms, auth widgets, checkout blocks, and UI compositions' },
];

const SOURCE_FOLDERS = [
  'Buttons',
  'Cards',
  'Checkboxes',
  'Forms',
  'Inputs',
  'loaders',
  'Notifications',
  'Patterns',
  'Radio-buttons',
  'Toggle-switches',
  'Tooltips',
];

function sanitizeHtml(rawHtml) {
  let html = String(rawHtml || '');
  // Remove dangerous executable or framing elements completely
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
  html = html.replace(/<script\b[^>]*\/?>/gi, '');
  html = html.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>/gi, '');
  html = html.replace(/<iframe\b[^>]*\/?>/gi, '');
  html = html.replace(/<(object|embed|applet|base|meta|link)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  html = html.replace(/<(object|embed|applet|base|meta|link)\b[^>]*\/?>/gi, '');
  // Remove inline event handler attributes (onclick=, onload=, onerror=, etc.)
  html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Neutralize javascript:, vbscript:, and data:text/html URLs in attributes
  html = html.replace(
    /\b(href|src|xlink:href|formaction|action)\s*=\s*(["'])\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"']*\2/gi,
    '$1=$2#$2',
  );
  html = html.replace(
    /\b(href|src|xlink:href|formaction|action)\s*=\s*(?:javascript|vbscript):[^\s>]+/gi,
    '$1="#"',
  );
  return html.trim();
}

function sanitizeCss(rawCss) {
  let css = String(rawCss || '');
  // Strip closing style tags if malformed
  css = css.replace(/<\/?style\b[^>]*>/gi, '');
  // Strip @import rules that attempt external network loads
  css = css.replace(/@import\s+[^;]+;?/gi, '');
  // Strip legacy IE expression() or behavior:
  css = css.replace(/expression\s*\([^)]*\)/gi, 'none');
  css = css.replace(/behavior\s*:[^;]+;?/gi, '');
  // Neutralize javascript:/vbscript:/data:text/html inside url(...)
  css = css.replace(/url\(\s*(['"]?)\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^)]*\)/gi, 'none');
  return css.trim();
}

function splitHtmlAndCss(rawFileContent) {
  const styles = [];
  const withoutStyles = rawFileContent.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_match, cssBody) => {
    const cleaned = sanitizeCss(cssBody);
    if (cleaned) styles.push(cleaned);
    return '';
  });

  const html = sanitizeHtml(withoutStyles);
  const css = styles.join('\n\n').trim();
  return { html, css };
}

function parseAttributionAndTags(rawContent, fileName) {
  let author = '';
  const tagSet = new Set();

  // Extract from HTML or CSS Uiverse header comment
  const commentMatch = rawContent.match(/From Uiverse\.io by\s+([^\n\r*<-]+)/i);
  if (commentMatch && commentMatch[1]) {
    author = commentMatch[1].replace(/\s*-\s*Tags:.*$/i, '').trim();
  }

  const tagsMatch = rawContent.match(/Tags:\s*([^\n\r*<]+)/i);
  if (tagsMatch && tagsMatch[1]) {
    const rawTags = tagsMatch[1]
      .replace(/-->/g, '')
      .replace(/\*\//g, '')
      .split(/[,|]+/);
    for (const t of rawTags) {
      const normalized = t.trim().toLowerCase().replace(/[^a-z0-9\- ]/g, '').trim();
      if (normalized && normalized.length <= 32) {
        tagSet.add(normalized);
      }
    }
  }

  const baseName = fileName.replace(/\.html$/i, '');
  const underscoreIdx = baseName.indexOf('_');
  const slugPart = underscoreIdx > 0 ? baseName.slice(underscoreIdx + 1) : baseName;
  if (!author && underscoreIdx > 0) {
    author = baseName.slice(0, underscoreIdx);
  }
  author = (author || 'uiverse-community').trim();

  return {
    author,
    slugPart,
    tags: Array.from(tagSet).slice(0, 10),
  };
}

function titleCase(str) {
  return str
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

function buildDisplayName(slugPart, folder, tags) {
  const genericTags = new Set([
    'button', 'buttons', 'card', 'cards', 'loader', 'loaders', 'input', 'inputs',
    'form', 'forms', 'checkbox', 'checkboxes', 'switch', 'toggle', 'tooltip',
    'pattern', 'radio', 'simple', 'css', 'html', 'tailwind', 'tailwindcss', 'uiverse',
    'modern', 'cool', 'nice', 'clean', 'ui', 'component',
  ]);

  const descriptiveTag = tags.find((t) => !genericTags.has(t) && t.length >= 3);
  const cleanSlug = titleCase(slugPart);
  if (descriptiveTag) {
    const folderNounMap = {
      Buttons: 'Button',
      Cards: 'Card',
      Checkboxes: 'Checkbox',
      Forms: 'Form',
      Inputs: 'Input',
      loaders: 'Loader',
      Notifications: 'Notification',
      Patterns: 'Pattern',
      'Radio-buttons': 'Radio',
      'Toggle-switches': 'Switch',
      Tooltips: 'Tooltip',
    };
    const noun = folderNounMap[folder] || 'Component';
    const tagTitle = titleCase(descriptiveTag);
    if (!tagTitle.toLowerCase().includes(noun.toLowerCase())) {
      return `${tagTitle} ${noun} · ${cleanSlug}`;
    }
    return `${tagTitle} · ${cleanSlug}`;
  }
  return cleanSlug || titleCase(folder);
}

function classifyComponent({ folder, tags, html, css }) {
  const tagText = tags.join(' ').toLowerCase();
  const combinedText = `${tagText} ${html.slice(0, 600).toLowerCase()}`;
  const hasKeyframes = /@keyframes\b/i.test(css);

  // 1. Direct unambiguous folder mappings first
  if (folder === 'Patterns') return 'background-effects';
  if (folder === 'Toggle-switches') return 'switches';
  if (folder === 'Tooltips' || folder === 'Notifications') return 'interactive-elements';

  // 2. Navigation detection across radio/button/checkbox/card/form
  if (
    /\b(navbar|navigation|nav\s*bar|sidebar|hamburger|burger\s*menu|breadcrumb|pagination|segmented|tab\s*bar|tabs|nav\s*menu|dropdown\s*menu)\b/.test(
      tagText,
    ) ||
    (folder === 'Radio-buttons' && /\b(tab|nav|menu|segment|switch\s*bar)\b/.test(combinedText)) ||
    (folder === 'Checkboxes' && /\b(hamburger|burger|menu|navbar)\b/.test(combinedText))
  ) {
    return 'navigation';
  }

  // 3. Checkboxes & Radio-buttons -> Toggles
  if (folder === 'Checkboxes' || folder === 'Radio-buttons') {
    return 'toggles';
  }

  // 4. Text Effects detection
  if (
    /\b(glitch|typewriter|typing|typography|text[\s-]effect|gradient[\s-]text|neon[\s-]text|kinetic|marquee|text[\s-]animation|word[\s-]rotator|shimmer[\s-]text)\b/.test(
      tagText,
    ) ||
    (folder === 'loaders' && /\b(text|word|typing|glitch|letters?)\b/.test(tagText))
  ) {
    return 'text-effects';
  }

  // 5. Background Effects detection outside Patterns
  if (
    /\b(background|pattern|aurora|mesh[\s-]gradient|wallpaper|backdrop|grid[\s-]pattern|matrix[\s-]bg|starfield)\b/.test(
      tagText,
    )
  ) {
    return 'background-effects';
  }

  // 6. Interactive Elements detection (ratings, sliders, accordions, modals, players, alerts)
  if (
    /\b(tooltip|popover|rating|star[\s-]rating|accordion|modal|dropdown|alert|toast|notification|slider|range|music[\s-]player|audio[\s-]player|volume|share[\s-]button|social[\s-]tooltip|context[\s-]menu)\b/.test(
      tagText,
    )
  ) {
    return 'interactive-elements';
  }

  // 7. Animations showcase (3D cubes, solar systems, morphs, complex keyframe showcases)
  if (
    (folder === 'loaders' || folder === 'Cards' || folder === 'Buttons') &&
    (hasKeyframes || /\banimate-/.test(html)) &&
    /\b(3d|cube|orbit|solar|planet|galaxy|matrix|particle|confetti|morph|wave|ripple|pulse[\s-]ring|pendulum|dna|atom|fire|flame|rocket|clock|radar|neon[\s-]animation)\b/.test(
      tagText,
    )
  ) {
    return 'animations';
  }

  // 8. Primary category mappings
  if (folder === 'Buttons') return 'buttons';
  if (folder === 'Cards') return 'cards';
  if (folder === 'loaders') return 'loaders';
  if (folder === 'Inputs') return 'inputs';
  if (folder === 'Forms') {
    if (/\b(search|input|otp|pin|email[\s-]input|subscribe)\b/.test(tagText)) {
      return 'inputs';
    }
    return 'other-components';
  }

  return 'other-components';
}

function inferPreviewBg(html, css, styleMode) {
  const sample = `${html}\n${css}`.toLowerCase();
  if (styleMode === 'tailwind') {
    if (/\btext-white\b|\bbg-(?:zinc|slate|neutral|gray|stone)-(?:800|900|950)\b|\bbg-black\b/.test(sample)) {
      return 'dark';
    }
    if (/\btext-(?:black|gray-900|slate-900|zinc-900)\b/.test(sample)) {
      return 'light';
    }
    return 'dark';
  }
  if (/color\s*:\s*(?:#fff(?:fff)?|white|rgb\(\s*2[345]\d)/i.test(sample) || /#000|#111|#181818|#212121/.test(sample)) {
    return 'dark';
  }
  return 'dark';
}

function buildDescription({ categoryLabel, styleMode, tags, author, folder }) {
  const modeLabel = styleMode === 'tailwind' ? 'Tailwind CSS' : 'HTML & CSS';
  const topTags = tags.filter((t) => t.length >= 2).slice(0, 4);
  const tagPhrase = topTags.length > 0 ? ` featuring ${topTags.join(', ')}` : '';
  return `${modeLabel} ${categoryLabel.toLowerCase().replace(/s$/, '')} component from ${folder}${tagPhrase}. Created by ${author} under the MIT License.`;
}

async function compileTailwindForGalaxy(tailwindHtmlSnippets) {
  const combinedRaw = tailwindHtmlSnippets.join('\n');
  const inputCss = '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n';
  const result = await postcss([
    tailwindcss({
      content: [{ raw: combinedRaw, extension: 'html' }],
      darkMode: 'class',
      theme: { extend: {} },
      corePlugins: {
        preflight: true,
      },
    }),
  ]).process(inputCss, { from: undefined });

  // Compact whitespace without breaking CSS syntax
  return result.css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

async function main() {
  if (!fs.existsSync(SOURCE_DIR)) {
    console.error(`Source Galaxy repository not found at: ${SOURCE_DIR}`);
    process.exit(1);
  }

  fs.mkdirSync(CHUNKS_DIR, { recursive: true });

  // Copy upstream MIT license for attribution compliance
  const licensePath = path.join(SOURCE_DIR, 'LICENSE');
  let licenseText = 'MIT License - Copyright (c) 2023 Uiverse.io';
  if (fs.existsSync(licensePath)) {
    licenseText = fs.readFileSync(licensePath, 'utf8');
    fs.writeFileSync(path.join(OUT_DIR, 'LICENSE.txt'), licenseText, 'utf8');
  }

  const manifestItems = [];
  const chunks = Object.fromEntries(CATEGORY_DEFS.map((c) => [c.id, {}]));
  const categoryCounts = Object.fromEntries(CATEGORY_DEFS.map((c) => [c.id, 0]));
  const folderCounts = {};
  const tailwindSnippets = [];

  let totalDiscovered = 0;
  let cssCount = 0;
  let tailwindCount = 0;

  for (const folder of SOURCE_FOLDERS) {
    const folderPath = path.join(SOURCE_DIR, folder);
    if (!fs.existsSync(folderPath)) continue;

    const files = fs
      .readdirSync(folderPath)
      .filter((f) => f.toLowerCase().endsWith('.html'))
      .sort((a, b) => a.localeCompare(b));

    folderCounts[folder] = files.length;

    for (const fileName of files) {
      totalDiscovered += 1;
      const fullPath = path.join(folderPath, fileName);
      const rawContent = fs.readFileSync(fullPath, 'utf8');

      const { html, css } = splitHtmlAndCss(rawContent);
      const { author, slugPart, tags } = parseAttributionAndTags(rawContent, fileName);

      const styleMode = css.length > 0 ? 'css' : 'tailwind';
      if (styleMode === 'css') {
        cssCount += 1;
      } else {
        tailwindCount += 1;
        tailwindSnippets.push(html);
      }

      const category = classifyComponent({ folder, tags, html, css });
      const baseSlug = fileName.replace(/\.html$/i, '');
      const id = `${folder.toLowerCase()}-${baseSlug}`.replace(/[^a-z0-9_-]/gi, '-');
      const name = buildDisplayName(slugPart, folder, tags);
      const previewBg = inferPreviewBg(html, css, styleMode);

      manifestItems.push({
        id,
        name,
        author,
        category,
        sourceFolder: folder,
        sourcePath: `${folder}/${fileName}`,
        tags,
        styleMode,
        previewBg,
      });

      chunks[category][id] = {
        html,
        css,
        styleMode,
      };
      categoryCounts[category] += 1;
    }
  }

  // Write per-category chunk files
  let totalChunkBytes = 0;
  for (const cat of CATEGORY_DEFS) {
    const chunkPath = path.join(CHUNKS_DIR, `${cat.id}.json`);
    const payload = JSON.stringify(chunks[cat.id]);
    fs.writeFileSync(chunkPath, payload, 'utf8');
    totalChunkBytes += Buffer.byteLength(payload, 'utf8');
  }

  // Compile Tailwind stylesheet for Tailwind-only Galaxy components
  console.log(`Compiling Tailwind utilities for ${tailwindCount} Tailwind-mode Galaxy components...`);
  const tailwindCss = await compileTailwindForGalaxy(tailwindSnippets);
  fs.writeFileSync(path.join(OUT_DIR, 'galaxy-tailwind.css'), tailwindCss, 'utf8');

  // Write manifest.json
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sourceRepository: 'https://github.com/uiverse-io/galaxy',
    license: 'MIT',
    attribution: 'Copyright (c) 2023 Uiverse.io — Open-source UI components licensed under the MIT License.',
    stats: {
      totalDiscovered,
      totalIntegrated: manifestItems.length,
      cssComponents: cssCount,
      tailwindComponents: tailwindCount,
      sourceFolders: folderCounts,
    },
    categories: CATEGORY_DEFS.map((cat) => ({
      ...cat,
      count: categoryCounts[cat.id] || 0,
    })),
    items: manifestItems,
  };

  const manifestStr = JSON.stringify(manifest);
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), manifestStr, 'utf8');

  console.log('\nGalaxy UI Catalog build complete:');
  console.log(`  Total discovered : ${totalDiscovered}`);
  console.log(`  Total integrated : ${manifestItems.length}`);
  console.log(`  CSS / Tailwind   : ${cssCount} / ${tailwindCount}`);
  console.log(`  Manifest size    : ${(Buffer.byteLength(manifestStr) / 1024).toFixed(1)} KB`);
  console.log(`  Chunks total     : ${(totalChunkBytes / 1024 / 1024).toFixed(2)} MB across ${CATEGORY_DEFS.length} files`);
  console.log(`  Tailwind bundle  : ${(Buffer.byteLength(tailwindCss) / 1024).toFixed(1)} KB`);
  console.log('\nCategory breakdown:');
  for (const cat of manifest.categories) {
    console.log(`  - ${cat.label.padEnd(22)} : ${cat.count}`);
  }
}

main().catch((err) => {
  console.error('Failed to build Galaxy catalog:', err);
  process.exit(1);
});
