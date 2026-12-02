import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const SRC = resolve(ROOT, 'src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(tsx|ts)$/.test(entry)) out.push(full);
  }
  return out;
}

const FILES = walk(SRC);
const CONFIG = readFileSync(resolve(ROOT, 'tailwind.config.cjs'), 'utf-8');
const PKG = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf-8'));

/** Tailwind 3.x ships this default opacity scale (no 15). */
const TAILWIND_DEFAULT_OPACITY = [
  '0', '5', '10', '20', '25', '30', '40', '50', '60', '70', '75', '80', '90', '95', '100',
];

/** Opacity steps added by tailwind.config.cjs on top of the defaults. */
function configuredOpacitySteps(): string[] {
  const block = CONFIG.match(/opacity:\s*\{([\s\S]*?)\n\s*\},/);
  if (!block) return [];
  const steps: string[] = [];
  const re = /"([0-9.]+)"\s*:/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block[1])) !== null) steps.push(m[1]);
  return steps;
}

const EFFECTIVE_OPACITY = new Set([...TAILWIND_DEFAULT_OPACITY, ...configuredOpacitySteps()]);

const CLASS_ATTR = /class(?:Name)?\s*=\s*["'`]([^"'`]{2,600})["'`]/g;

function classTokens(): Array<{ token: string; file: string }> {
  const out: Array<{ token: string; file: string }> = [];
  for (const file of FILES) {
    if (file.includes('/test/')) continue;
    const src = readFileSync(file, 'utf-8');
    let m: RegExpExecArray | null;
    CLASS_ATTR.lastIndex = 0;
    while ((m = CLASS_ATTR.exec(src)) !== null) {
      for (const raw of m[1].split(/\s+/)) {
        const token = raw.trim();
        if (!token || token.includes('$') || token.includes('{') || token.includes('}')) continue;
        if (!/^[a-zA-Z0-9]/.test(token)) continue;
        out.push({ token, file: file.replace(ROOT + '/', '') });
      }
    }
  }
  return out;
}

describe('Tailwind utilities must actually reach the bundle', () => {
  const tokens = classTokens();

  it('declares the opacity steps the UI depends on (incl. /15)', () => {
    expect(EFFECTIVE_OPACITY.has('15')).toBe(true);
    expect(configuredOpacitySteps()).toContain('15');
  });

  it('never uses an opacity modifier outside the configured scale', () => {
    // Only colour utilities take an opacity modifier. Fractional spacing
    // utilities such as left-1/2 or h-1/3 use a slash too.
    const COLOR_UTILS = /^(?:bg|text|border|ring|outline|fill|stroke|shadow|divide|from|via|to|placeholder|caret|accent|decoration)-/;
    const offenders = tokens.filter(({ token }) => {
      const base = token.split(':').pop() || '';
      if (!COLOR_UTILS.test(base)) return false;
      const m = base.match(/\/([0-9.]+)$/);
      if (!m) return false;
      // arbitrary opacity values are written as /[.15]
      if (/\/[.[]/.test(base)) return false;
      return !EFFECTIVE_OPACITY.has(m[1]);
    });
    expect(offenders.map((o) => `${o.token} (${o.file})`)).toEqual([]);
  });

  it('never uses min-h-<n> / min-w-<n> (Tailwind 3.x has no spacing scale there)', () => {
    const offenders = tokens.filter(({ token }) => {
      const base = token.split(':').pop() || '';
      // min-h-0 / min-w-0 ARE valid; only numeric steps above zero are dropped.
      return /^(min-h|min-w)-[0-9]+$/.test(base) && !/^(min-h|min-w)-0$/.test(base);
    });
    expect(offenders.map((o) => `${o.token} (${o.file})`)).toEqual([]);
  });

  it('never uses size-<n> (added in Tailwind 3.4)', () => {
    const offenders = tokens.filter(({ token }) => {
      const base = token.split(':').pop() || '';
      return /^size-[0-9]+$/.test(base) || /^size-\[/.test(base);
    });
    expect(offenders.map((o) => `${o.token} (${o.file})`)).toEqual([]);
  });

  it('never uses aspect-<n>/<n> (added in Tailwind 3.4)', () => {
    const offenders = tokens.filter(({ token }) => {
      const base = token.split(':').pop() || '';
      return /^aspect-[0-9]+\/[0-9]+$/.test(base);
    });
    expect(offenders.map((o) => `${o.token} (${o.file})`)).toEqual([]);
  });

  it('never uses text-balance / text-pretty (added in Tailwind 3.4)', () => {
    const offenders = tokens.filter(({ token }) => {
      const base = token.split(':').pop() || '';
      return base === 'text-balance' || base === 'text-pretty';
    });
    expect(offenders.map((o) => `${o.token} (${o.file})`)).toEqual([]);
  });

  it('never uses prose-* without the typography plugin', () => {
    const hasTypography = Boolean(
      (PKG.dependencies && PKG.dependencies['@tailwindcss/typography']) ||
      (PKG.devDependencies && PKG.devDependencies['@tailwindcss/typography']),
    );
    if (hasTypography) return;
    const offenders = tokens.filter(({ token }) => {
      const base = token.split(':').pop() || '';
      // Plain prose is a hook used by src/index.css (view density rules) and
      // stays; every prose-* modifier is dropped without the typography plugin.
      return /^prose-/.test(base);
    });
    expect(offenders.map((o) => `${o.token} (${o.file})`)).toEqual([]);
  });
});
