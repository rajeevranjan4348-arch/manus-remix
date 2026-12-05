import { describe, it, expect } from 'vitest';
import {
  buildGalaxyPreviewDocument,
  splitGalaxySource,
} from '../src/features/galaxy/lib/galaxyPreviewDocument';
import { parseGalaxyComponent, parseGalaxyManifest } from '../src/features/galaxy/lib/galaxyManifestLoader';

const SOURCE = [
  '<button class="cta">',
  '  <span>Contact Us</span>',
  '</button>',
  '',
  '<style>',
  '.cta { color: #552da8; }',
  '</style>',
].join('\n');

describe('Galaxy preview document', () => {
  it('produces a complete HTML document', () => {
    const doc = buildGalaxyPreviewDocument(SOURCE);
    expect(doc.startsWith('<!doctype html>')).toBe(true);
    expect(doc).toContain('<meta charset="utf-8">');
    expect(doc).toContain('</html>');
  });

  it('keeps the component markup and stylesheet verbatim', () => {
    const doc = buildGalaxyPreviewDocument(SOURCE);
    expect(doc).toContain('<button class="cta">');
    expect(doc).toContain('.cta { color: #552da8; }');
  });

  it('injects the base stylesheet before the component stylesheet', () => {
    const doc = buildGalaxyPreviewDocument(SOURCE);
    expect(doc.indexOf('box-sizing:border-box')).toBeGreaterThan(-1);
    expect(doc.indexOf('box-sizing:border-box')).toBeLessThan(doc.indexOf('.cta {'));
  });

  it('uses a centred layout for single root components', () => {
    const doc = buildGalaxyPreviewDocument(SOURCE, { roots: 1 });
    expect(doc).toContain('display:flex');
    expect(doc).toContain('<body>');
    expect(doc).not.toContain('<body data-galaxy-multi-root');
  });

  it('stacks multi root components instead of centring them in a row', () => {
    const doc = buildGalaxyPreviewDocument(SOURCE, { roots: 3 });
    expect(doc).toContain('<body data-galaxy-multi-root="true">');
  });

  it('links the Tailwind runtime only for components that need it', () => {
    expect(buildGalaxyPreviewDocument(SOURCE, { styleMode: 'tailwind' })).toContain(
      '/galaxy/galaxy-tailwind.css'
    );
    expect(buildGalaxyPreviewDocument(SOURCE, { styleMode: 'custom' })).toContain(
      '/galaxy/galaxy-utilities.css'
    );
  });

  it('marks the document as dark so dark: utilities follow the app theme', () => {
    expect(buildGalaxyPreviewDocument(SOURCE, { dark: true })).toContain('<html lang="en" class="dark">');
    expect(buildGalaxyPreviewDocument(SOURCE, { dark: false })).toContain('<html lang="en">');
  });

  it('paints the requested surface behind the component', () => {
    expect(buildGalaxyPreviewDocument(SOURCE, { surface: 'light' })).toContain('background:#ffffff');
    expect(buildGalaxyPreviewDocument(SOURCE, { surface: 'dark' })).toContain('background:#0b0b0b');
    expect(buildGalaxyPreviewDocument(SOURCE, { surface: 'transparent' })).toContain(
      'background:transparent'
    );
  });

  it('splits a source file into markup and css', () => {
    const { markup, css } = splitGalaxySource(SOURCE);
    expect(markup).toContain('<button class="cta">');
    expect(markup).not.toContain('<style>');
    expect(css).toContain('.cta { color: #552da8; }');
    expect(css).not.toContain('<button');
  });
});

describe('Galaxy manifest parsing', () => {
  it('accepts a well formed record', () => {
    const parsed = parseGalaxyComponent({
      id: 'buttons/a',
      name: 'a',
      author: 'someone',
      category: 'buttons',
      tags: ['button'],
      traits: ['interactive'],
      roots: 1,
      bytes: 10,
    });
    expect(parsed?.id).toBe('buttons/a');
    expect(parsed?.traits).toEqual(['interactive']);
  });

  it('drops records with an unknown category instead of throwing', () => {
    expect(
      parseGalaxyComponent({ id: 'x', name: 'x', author: 'y', category: 'nope', tags: [], traits: [] })
    ).toBeNull();
    expect(parseGalaxyComponent({ id: '', name: 'x', author: 'y', category: 'buttons', tags: [], traits: [] })).toBeNull();
    expect(parseGalaxyComponent(null)).toBeNull();
  });

  it('keeps the valid rows of a partially broken manifest', () => {
    const manifest = parseGalaxyManifest({
      version: 1,
      components: [
        { id: 'buttons/a', name: 'a', author: 'x', category: 'buttons', tags: [], traits: [] },
        { id: 'broken' },
      ],
    });
    expect(manifest.components).toHaveLength(1);
    expect(manifest.total).toBe(1);
  });

  it('rejects a manifest without a components array', () => {
    expect(() => parseGalaxyManifest({})).toThrow();
  });
});
