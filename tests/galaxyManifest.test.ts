import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GALAXY_CATEGORIES, buildGalaxyCollections } from '../src/features/galaxy/lib/galaxyCatalog';
import { parseGalaxyManifest, parseGalaxyManifestIndex } from '../src/features/galaxy/lib/galaxyManifestLoader';
import type { GalaxyComponent } from '../src/features/galaxy/types';

const REPO = path.resolve(__dirname, '..');
const GALAXY_DIR = path.join(REPO, 'public', 'galaxy');
const MANIFEST_PATH = path.join(GALAXY_DIR, 'manifest.json');

function readManifest(): { components: GalaxyComponent[]; total: number; counts: Record<string, number> } {
  // The shipped manifest is a small index that points at component record
  // parts under public/galaxy/manifest/. Mirror the runtime loader
  // (loadGalaxyManifest) by reading the index and stitching every part.
  const index = parseGalaxyManifestIndex(JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8')));
  const components: GalaxyComponent[] = [];
  for (const part of index.parts) {
    const raw = fs.readFileSync(path.join(GALAXY_DIR, part), 'utf-8');
    for (const component of parseGalaxyManifest(JSON.parse(raw)).components) {
      components.push(component);
    }
  }
  return {
    components,
    total: components.length,
    counts: index.counts,
  } as never;
}

function listComponentFiles(): string[] {
  const out: string[] = [];
  for (const folder of fs.readdirSync(GALAXY_DIR, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const dir = path.join(GALAXY_DIR, folder.name);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.html')) {
        out.push(folder.name + '/' + entry.name.replace(/\.html$/, ''));
      }
    }
  }
  return out;
}

const manifest = readManifest();

// Component sources live on a NAS mount, so they are read once for the suite.
const sources = new Map<string, string>();
function readSource(id: string): string {
  let text = sources.get(id);
  if (text === undefined) {
    text = fs.readFileSync(path.join(GALAXY_DIR, id + '.html'), 'utf-8');
    sources.set(id, text);
  }
  return text;
}

describe('Galaxy UI manifest', () => {
  beforeAll(() => {
    for (const component of manifest.components) readSource(component.id);
  }, 120000);

  it('indexes every component file that ships in public/galaxy', () => {
    const onDisk = listComponentFiles();
    expect(onDisk.length).toBeGreaterThan(3000);

    const indexed = new Set(manifest.components.map((component) => component.id));
    expect(indexed.size).toBe(manifest.components.length);

    const missing = onDisk.filter((id) => !indexed.has(id));
    expect(missing, 'components on disk but absent from the manifest').toEqual([]);
  }, 60000);

  it('never points at a file that does not exist', () => {
    const missing = manifest.components
      .filter((component) => !fs.existsSync(path.join(GALAXY_DIR, component.id + '.html')))
      .map((component) => component.id);
    expect(missing, 'manifest entries without a source file').toEqual([]);
  }, 60000);

  it('gives every component a unique id, author and name', () => {
    expect(new Set(manifest.components.map((c) => c.id)).size).toBe(manifest.components.length);
    for (const component of manifest.components) {
      expect(component.author.length).toBeGreaterThan(0);
      expect(component.name.length).toBeGreaterThan(0);
      expect(component.category).toBeTruthy();
    }
  });

  it('populates every one of the twelve collections', () => {
    const { counts } = buildGalaxyCollections(manifest.components);
    for (const category of GALAXY_CATEGORIES) {
      expect(counts[category.id], category.id + ' collection is empty').toBeGreaterThan(0);
    }
  });

  it('keeps the largest folder (buttons) fully indexed', () => {
    const buttons = manifest.components.filter((component) => component.category === 'buttons');
    expect(buttons.length).toBeGreaterThan(1000);
  });

  it('keeps the MIT license and the upstream attribution next to the assets', () => {
    const license = fs.readFileSync(path.join(GALAXY_DIR, 'LICENSE'), 'utf-8');
    expect(license).toMatch(/MIT License/i);
    expect(license).toMatch(/Uiverse/i);
  });

  it('keeps the original Uiverse attribution comment inside the component sources', () => {
    const sample = manifest.components.slice(0, 60);
    const withAttribution = sample.filter((component) => {
      return readSource(component.id).includes('From Uiverse.io by');
    });
    expect(withAttribution.length).toBeGreaterThan(sample.length * 0.8);
  });

  it('never rewrites the component markup or stylesheet', () => {
    // The shipped files must still be raw fragments: markup plus (for the
    // components that style themselves) a <style> block, with no
    // <html>/<head>/<body> wrapper and no <script> tag anywhere.
    for (const component of manifest.components) {
      const lower = readSource(component.id).toLowerCase();
      // No component may contain script: the preview frame is sandboxed and
      // the library is pure HTML + CSS.
      expect(lower, component.id).not.toContain('<script');
      if (component.styleMode === 'custom') {
        expect(lower, component.id).toContain('<style');
      } else {
        expect(lower, component.id).not.toContain('<style');
      }
    }

    // Exactly one upstream source embeds a whole HTML document inside its
    // <style> block. It is shipped verbatim and rendered as-is.
    const wrapped = manifest.components.filter((component) => {
      const source = readSource(component.id);
      return /<html[\s>]/i.test(source) || /<body[\s>]/i.test(source);
    });
    expect(wrapped.length).toBeLessThanOrEqual(1);
  });

  it('ships the Tailwind preview stylesheets the library depends on', () => {
    const utilities = fs.readFileSync(path.join(GALAXY_DIR, 'galaxy-utilities.css'), 'utf-8');
    const tailwind = fs.readFileSync(path.join(GALAXY_DIR, 'galaxy-tailwind.css'), 'utf-8');
    // Tailwind-only components need the preflight reset plus the utilities.
    expect(tailwind).toContain('*,:after,:before');
    expect(tailwind).toContain('.bg-gradient-to-r');
    // Components with their own stylesheet must not get the preflight reset.
    expect(utilities).not.toContain('*,:after,:before');
    expect(utilities.length).toBeGreaterThan(1000);
  });

  it('classifies every component into a styling mode', () => {
    const tailwindOnly = manifest.components.filter((c) => c.styleMode === 'tailwind');
    const custom = manifest.components.filter((c) => c.styleMode === 'custom');
    expect(tailwindOnly.length + custom.length).toBe(manifest.components.length);
    expect(tailwindOnly.length).toBeGreaterThan(300);
    expect(custom.length).toBeGreaterThan(3000);
  });
});
