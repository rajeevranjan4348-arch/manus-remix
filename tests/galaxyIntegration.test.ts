import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(__dirname, '..');

function read(relPath: string): string {
  return fs.readFileSync(path.join(REPO, relPath), 'utf-8');
}

describe('Galaxy UI Collection integration', () => {
  it('registers a /galaxy route in the router', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('path="/galaxy"');
    expect(app).toContain('<GalaxyCollectionPage onOpenSidebar={handleToggleSidebar} />');
  });

  it('lazy-loads the collection so it never enters the main bundle', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('const GalaxyCollectionPage = lazy(loadGalaxyCollectionPage);');
  });

  it('preloads the collection through the existing instant preload cache', () => {
    const preloader = read('src/lib/instantPreload.ts');
    expect(preloader).toContain('export const loadGalaxyCollectionPage = createCachedLoader(');
    expect(preloader).toContain('export function preloadGalaxyCollectionPage(): void {');
  });

  it('exposes the collection from the sidebar explore section', () => {
    const sidebar = read('src/components/layout/Sidebar.tsx');
    expect(sidebar).toContain('data-testid="sidebar-explore-galaxy"');
    expect(sidebar).toContain('Galaxy UI');
    expect(sidebar).toContain("navigate('/galaxy')");
    expect(sidebar).toContain('preloadGalaxyCollectionPage');
  });

  it('keeps the explore section highlighted while the collection is open', () => {
    const sidebar = read('src/components/layout/Sidebar.tsx');
    expect(sidebar).toContain("location.pathname.startsWith('/galaxy')");
  });

  it('keeps the galaxy assets out of the service worker precache', () => {
    const buildSw = read('scripts/build-sw.mjs');
    expect(buildSw).toContain("relPosix.startsWith('galaxy/')");
    expect(buildSw).toContain("relPosix !== 'galaxy/manifest.json'");
  });

  it('does not add a new runtime dependency', () => {
    const pkg = JSON.parse(read('package.json'));
    const dependencies = Object.keys(pkg.dependencies || {});
    const devDependencies = Object.keys(pkg.devDependencies || {});
    const added = [...dependencies, ...devDependencies].filter((name) =>
      /galaxy|uiverse/i.test(name)
    );
    expect(added).toEqual([]);
  });

  it('does not introduce global CSS rules for the collection', () => {
    // Every galaxy style is either a Tailwind utility or an existing utility
    // class, so src/index.css stays untouched by the integration.
    const indexCss = read('src/index.css');
    expect(indexCss).not.toMatch(/\.galaxy-[a-z-]+\s*\{/);
  });
});

describe('Galaxy UI Collection sidebar discoverability', () => {
  it('keeps the explore section open while the collection is on screen', () => {
    const sidebar = fs.readFileSync(
      path.resolve(__dirname, '../src/components/layout/Sidebar.tsx'),
      'utf-8'
    );
    expect(sidebar).toContain("location.pathname.startsWith('/galaxy')");
    // The Explore section opens itself when the collection is on screen, and
    // the entries stay reachable with the keyboard.
    expect(sidebar).toContain('setShowExploreMenu(true);');
    expect(sidebar).toContain('tabIndex={showExploreMenu ? 0 : -1}');
    // Other Explore destinations must keep their existing behaviour.
    expect(sidebar).not.toContain('isExploreExpanded');
  });
});
