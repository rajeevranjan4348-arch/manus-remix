/**
 * Galaxy UI Collection — preview stylesheet generator
 *
 * 433 of the 3,802 Galaxy components ship no <style> block at all: they are
 * written with Tailwind utility classes and expect the Tailwind runtime to
 * exist. To render them faithfully the preview iframe needs a stylesheet.
 *
 * This script builds two small stylesheets that contain *only* the Tailwind
 * utilities the Galaxy library actually uses:
 *
 *   galaxy-tailwind.css    Tailwind preflight + the utilities used by the
 *                          components that ship their own markup only. Those
 *                          were authored against Tailwind's preflight reset.
 *   galaxy-utilities.css   The utilities used by components that ship their
 *                          own <style> block, without preflight, so their own
 *                          CSS is never disturbed.
 *
 * The stock Tailwind palette is used on purpose: the application overrides
 * Tailwind's colours with a monochrome scale, which would recolour the
 * components and break their original appearance.
 *
 * Usage: node scripts/build-galaxy-preview-css.mjs [--check]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const galaxyDir = path.join(rootDir, 'public', 'galaxy');
const tailwindBin = path.join(rootDir, 'node_modules', '.bin', 'tailwindcss');

const UTILITIES_OUT = path.join(galaxyDir, 'galaxy-utilities.css');
const TAILWIND_OUT = path.join(galaxyDir, 'galaxy-tailwind.css');

/** Collects the class tokens used by each group of components. */
function collectClassTokens() {
  const withoutStyle = new Set();
  const withStyle = new Set();

  for (const folder of fs.readdirSync(galaxyDir, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const dir = path.join(galaxyDir, folder.name);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
      const source = fs.readFileSync(path.join(dir, entry.name), 'utf8');
      const tokens = new Set();
      const classRe = /class\s*=\s*["']([^"']+)["']/g;
      let match;
      while ((match = classRe.exec(source)) !== null) {
        for (const token of match[1].split(/\s+/)) {
          if (token) tokens.add(token);
        }
      }
      const target = /<style[^>]*>/i.test(source) ? withStyle : withoutStyle;
      for (const token of tokens) target.add(token);
    }
  }

  return { withoutStyle: [...withoutStyle].sort(), withStyle: [...withStyle].sort() };
}

/**
 * Utilities that only exist in Tailwind v3.4+ but not in the pinned 3.3.5
 * used by this repository. They are few, so they are written by hand.
 */
const SIZE_UTILITIES = {
  'size-4': '1rem',
  'size-5': '1.25rem',
  'size-6': '1.5rem',
  'size-7': '1.75rem',
  'size-8': '2rem',
  'size-10': '2.5rem',
  'size-15': '3.75rem',
  'size-20': '5rem',
  'size-36': '9rem',
};

function buildSupplement() {
  const rules = [];
  for (const [name, size] of Object.entries(SIZE_UTILITIES)) {
    rules.push('.' + name + '{width:' + size + ';height:' + size + '}');
  }
  rules.push('.aspect-square{aspect-ratio:1/1}');
  rules.push('.aspect-video{aspect-ratio:16/9}');
  rules.push('.aspect-\\[2\\/0\\.75\\]{aspect-ratio:2/0.75}');
  rules.push('.text-pretty{text-wrap:pretty}');
  return rules.join('\n');
}

function runTailwind(configPath, inputPath, outputPath) {
  execFileSync(
    tailwindBin,
    ['-c', configPath, '-i', inputPath, '-o', outputPath, '--minify'],
    { stdio: ['ignore', 'ignore', 'inherit'], cwd: rootDir }
  );
  return fs.readFileSync(outputPath, 'utf8');
}

function writeTailwind(configPath, inputPath, outputPath, tokens) {
  fs.writeFileSync(
    configPath,
    'module.exports = {\n' +
      '  content: [],\n' +
      '  darkMode: "class",\n' +
      '  safelist: ' +
      JSON.stringify(tokens) +
      ',\n' +
      '  theme: { extend: {} },\n' +
      '  plugins: [],\n' +
      '};\n',
    'utf8'
  );
  fs.writeFileSync(inputPath, '@tailwind utilities;\n', 'utf8');
  return runTailwind(configPath, inputPath, outputPath);
}

function build() {
  if (!fs.existsSync(tailwindBin)) {
    throw new Error('Tailwind CLI not found at ' + tailwindBin + ' — run bun install first.');
  }

  const groups = collectClassTokens();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-tw-'));

  const configPath = path.join(workDir, 'tailwind.config.cjs');
  const inputPath = path.join(workDir, 'input.css');

  // Components that ship their own <style>: utilities only, no preflight.
  const utilities = writeTailwind(
    configPath,
    inputPath,
    path.join(workDir, 'utilities.out.css'),
    groups.withStyle
  );

  // Components without any <style>: preflight + utilities.
  const tailwind = writeTailwind(
    configPath,
    inputPath,
    path.join(workDir, 'tailwind.out.css'),
    groups.withoutStyle
  );

  // The preflight variant needs its own run (base + utilities).
  fs.writeFileSync(
    configPath,
    'module.exports = {\n' +
      '  content: [],\n' +
      '  darkMode: "class",\n' +
      '  safelist: ' +
      JSON.stringify(groups.withoutStyle) +
      ',\n' +
      '  theme: { extend: {} },\n' +
      '  plugins: [],\n' +
      '};\n',
    'utf8'
  );
  fs.writeFileSync(inputPath, '@tailwind base;\n@tailwind utilities;\n', 'utf8');
  const tailwindWithBase = runTailwind(
    configPath,
    inputPath,
    path.join(workDir, 'tailwind-base.out.css')
  );

  const header =
    '/* Galaxy UI Collection preview stylesheet — generated by ' +
    'scripts/build-galaxy-preview-css.mjs. Do not edit. */\n';

  fs.writeFileSync(
    UTILITIES_OUT,
    header + utilities.trim() + '\n' + buildSupplement() + '\n',
    'utf8'
  );
  fs.writeFileSync(
    TAILWIND_OUT,
    header + tailwindWithBase.trim() + '\n' + buildSupplement() + '\n',
    'utf8'
  );

  fs.rmSync(workDir, { recursive: true, force: true });

  return {
    withoutStyleTokens: groups.withoutStyle.length,
    withStyleTokens: groups.withStyle.length,
    utilities: fs.statSync(UTILITIES_OUT).size,
    tailwind: fs.statSync(TAILWIND_OUT).size,
  };
}

function hashFile(filePath) {
  return crypto.createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
}

function main() {
  if (!fs.existsSync(galaxyDir)) {
    console.error('[galaxy] Missing ' + galaxyDir);
    process.exit(1);
  }

  if (process.argv.includes('--check')) {
    const before = [hashFile(UTILITIES_OUT), hashFile(TAILWIND_OUT)];
    build();
    const after = [hashFile(UTILITIES_OUT), hashFile(TAILWIND_OUT)];
    if (before[0] !== after[0] || before[1] !== after[1]) {
      console.error(
        '[galaxy] preview stylesheets are out of date — run: node scripts/build-galaxy-preview-css.mjs'
      );
      process.exit(1);
    }
    console.log('[galaxy] preview stylesheets are up to date');
    return;
  }

  const result = build();
  console.log(
    '[galaxy] preview stylesheets written: ' +
      result.withoutStyleTokens +
      ' / ' +
      result.withStyleTokens +
      ' class tokens -> utilities ' +
      (result.utilities / 1024).toFixed(1) +
      ' kB, tailwind ' +
      (result.tailwind / 1024).toFixed(1) +
      ' kB'
  );
}

main();
